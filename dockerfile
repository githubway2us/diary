FROM node:20-slim

WORKDIR /app

# ติดตั้ง build tools + Python + sqlite dev
RUN apt-get update && apt-get install -y \
    python3 \
    python3-pip \
    python3-distutils \
    build-essential \
    sqlite3 \
    libsqlite3-dev \
    bash \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./

RUN npm install --build-from-source

COPY . .

RUN mkdir -p public/uploads

EXPOSE 3000

CMD ["node", "server.js"]
