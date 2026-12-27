# Targets: "judge" (default, production) and "suite" (tests only, never deployed as the judge).

FROM golang:1.27.5-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ENV CGO_ENABLED=0
RUN go vet ./... \
 && go test ./cmd/... \
 && go build -trimpath -ldflags="-s -w" -o /out/zap-judge ./cmd/zap-judge \
 && go build -trimpath -o /out/sandbox-suite ./cmd/sandbox-suite \
 && go test -c -trimpath -o /out/sandbox.test ./internal/sandbox \
 && go test -c -trimpath -o /out/language.test ./internal/language \
 && go test -c -trimpath -o /out/harness.test ./internal/harness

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
COPY --from=build /out/sandbox-suite /out/sandbox.test /out/language.test /out/harness.test /suite/
CMD ["/suite/sandbox-suite"]

# The judge starts as root because only root can set up the isolation and the memory
# limit. Student code never runs as root (see README). The binary must stay outside
# /usr, which student code can read.
FROM runtime AS judge
COPY --from=build /out/zap-judge /judge/zap-judge
ENV PORT=8080
EXPOSE 8080
CMD ["/judge/zap-judge"]
