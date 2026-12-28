# Targets: "judge" (default, production), "suite" (tests only, never deployed as the judge)
# "compare" (both judges next to each other) and "faults" (several judges and a database
# that are broken on purpose). The last three are only for tests, here and in the pipeline.

FROM golang:1.27.5-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ENV CGO_ENABLED=0
RUN go vet ./... \
 && go test ./cmd/... ./internal/play ./internal/server ./internal/store ./internal/teststore \
 && go build -trimpath -ldflags="-s -w" -o /out/zap-judge ./cmd/zap-judge \
 && go build -trimpath -o /out/sandbox-suite ./cmd/sandbox-suite \
 && go test -c -trimpath -o /out/sandbox.test ./internal/sandbox \
 && go test -c -trimpath -o /out/language.test ./internal/language \
 && go test -c -trimpath -o /out/harness.test ./internal/harness \
 && go test -c -trimpath -o /out/judge.test ./internal/judge \
 && go test -c -trimpath -o /out/server.test ./internal/server \
 && go test -c -trimpath -o /out/service.test ./cmd/zap-judge

# The same system and language packages as ZAP-BE/Dockerfile.executor-api, so the
# versions match.
FROM ubuntu:24.04 AS runtime
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates build-essential g++ openjdk-21-jdk-headless python3 nodejs \
 && rm -rf /var/lib/apt/lists/*
COPY prepare-languages.sh /tmp/
RUN /tmp/prepare-languages.sh && rm /tmp/prepare-languages.sh

FROM runtime AS suite
COPY --from=build /out/sandbox-suite /out/sandbox.test /out/language.test /out/harness.test \
  /out/judge.test /out/server.test /out/service.test /suite/
CMD ["/suite/sandbox-suite"]

# The packages that the first executor needs. Its code is mounted, see README.
FROM runtime AS compare
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends python3-pip \
 && rm -rf /var/lib/apt/lists/* \
 && pip3 install --no-cache-dir --break-system-packages fastapi pydantic pydantic-settings pymongo google-cloud-tasks google-auth
COPY --from=build /out/zap-judge /judge/zap-judge

FROM compare AS faults
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends iproute2 iptables libcurl4t64 \
 && rm -rf /var/lib/apt/lists/*
COPY --from=mongo:8 /usr/bin/mongod /usr/bin/mongod

# The judge starts as root because only root can set up the isolation and the memory
# limit. Student code never runs as root (see README). The binary must stay outside
# /usr, which student code can read.
FROM runtime AS judge
COPY --from=build /out/zap-judge /judge/zap-judge
# Keeps the judge's own memory small; most of the machine's 2 GB is for the program.
ENV PORT=8080 GOMEMLIMIT=200MiB
EXPOSE 8080
CMD ["/judge/zap-judge"]
