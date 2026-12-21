FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json server.js ./
COPY lib ./lib
COPY data ./data
COPY public ./public
ENV PORT=3456
EXPOSE 3456
CMD ["node", "server.js"]
