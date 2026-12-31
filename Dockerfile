FROM node:20-alpine
WORKDIR /app
COPY . .
ENV DATA_DIR=/app/data
EXPOSE 3100
CMD ["node", "server/index.mjs"]
