# Phase 0 of WhatsApp calls: a throwaway check, not part of the app. Chromium + a virtual screen (WhatsApp Web refuses headless).
FROM mcr.microsoft.com/playwright:v1.49.1-noble
WORKDIR /spike
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY spike.mjs ./
CMD ["xvfb-run", "-a", "-s", "-screen 0 1280x800x24", "node", "spike.mjs"]
