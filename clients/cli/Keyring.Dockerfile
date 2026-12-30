# Only for tests/cli-device.mjs. Never mount a real user's D-Bus socket.
FROM python:3.11-slim-bookworm
RUN apt-get update -qq && \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        dbus-daemon libsecret-tools gnome-keyring && \
    useradd --create-home --uid=1000 --home-dir /work/user agent
USER 1000:1000
