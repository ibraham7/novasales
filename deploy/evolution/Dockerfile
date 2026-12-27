# The Evolution image already running on the server, with one fix added (see patch-ads.cjs).
ARG BASE
FROM ${BASE}
COPY patch-ads.cjs /tmp/patch-ads.cjs
RUN node /tmp/patch-ads.cjs && rm /tmp/patch-ads.cjs
