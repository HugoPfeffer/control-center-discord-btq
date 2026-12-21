# The one-shot audio converter the control plane creates per upload (D-57).
# Build context is the repository root: docker build -f platform/transcoder/Dockerfile .
# The control plane runs it with no network, a read-only root and fixed arguments
# (FFMPEG_ARGS in platform/control-plane/src/media/transcoder.ts); the file is on stdin.
FROM alpine:3.23
RUN apk add --no-cache ffmpeg
USER 65534:65534
ENTRYPOINT ["ffmpeg"]
