FROM node:20-alpine
WORKDIR /app
RUN npm install pg@8
COPY . .
USER node
CMD ["node", "server.js"]
