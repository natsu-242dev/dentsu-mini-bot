FROM node:20-slim

# ffmpeg est fourni par la dépendance ffmpeg-static ; yt-dlp utilise Node.
WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

# Le bot écoute le site de jumelage et /health sur PORT (8080 par défaut).
ENV PORT=8080
EXPOSE 8080

CMD ["npm", "start"]
