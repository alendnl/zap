# The live quiz service. The pipeline runs the tests before it builds this.
FROM golang:1.27.5-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/zap-quiz ./cmd/zap-quiz

# Only the program, and the certificates for its connections to Redis, MongoDB and the API.
FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /out/zap-quiz /zap-quiz
USER 65532:65532
ENTRYPOINT ["/zap-quiz"]
