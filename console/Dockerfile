FROM node:22-alpine AS build

WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY index.html ./
COPY src ./src

ARG VITE_SERVICE_URL=/service
ARG VITE_AGENT_URL=/agent
ARG VITE_ENVIRONMENT=DEMO
ARG VITE_MOCK=0
ENV VITE_SERVICE_URL=${VITE_SERVICE_URL} \
    VITE_AGENT_URL=${VITE_AGENT_URL} \
    VITE_ENVIRONMENT=${VITE_ENVIRONMENT} \
    VITE_MOCK=${VITE_MOCK}
RUN npm run build

FROM nginx:1.27-alpine
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80 443
