# Phase 0 of WhatsApp calls: a throwaway check, not part of the app. Chromium + a virtual screen (WhatsApp Web refuses headless).
FROM mcr.microsoft.com/playwright:v1.49.1-noble
# WITH_CHROME=1 also installs Google Chrome (x86_64 servers only), for a second try if Chromium shows no call button.
ARG WITH_CHROME=0
WORKDIR /spike
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
RUN if [ "$WITH_CHROME" = "1" ]; then npx playwright install --with-deps chrome; fi
RUN apt-get update && apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils && rm -rf /var/lib/apt/lists/*
COPY spike.mjs start.sh ./
# The virtual screen is started by hand: xvfb-run waits forever inside a container and node never starts.
ENV DISPLAY=:99
CMD ["sh", "start.sh"]
