# The calling service: WhatsApp Web in a real browser (it refuses headless), a virtual screen and virtual sound cards.
FROM mcr.microsoft.com/playwright:v1.49.1-noble
WORKDIR /line
RUN apt-get update && apt-get install -y --no-install-recommends pulseaudio pulseaudio-utils && rm -rf /var/lib/apt/lists/*
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY *.mjs start.sh ./
ENV DISPLAY=:99
CMD ["sh", "start.sh"]
