ARG PREVIOUS_FRONTEND=nginx:stable-alpine
FROM ${PREVIOUS_FRONTEND} AS previous

FROM node:22-alpine AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG REACT_APP_INNOPROG_ID=0
ARG REACT_APP_BOT_API_URL=/bot-api
ARG REACT_APP_WS_URL=https://ide.innoprog.ru
ARG REACT_APP_PARENT_APP_ORIGIN=https://app.innoprog.ru
ARG REACT_APP_PARENT_POST_MESSAGE_ALLOWED_ORIGINS=https://app.innoprog.ru,https://api.innoprog.ru,https://cabinet.innoprog.ru
ENV REACT_APP_BOT_API_URL=${REACT_APP_BOT_API_URL} \
    REACT_APP_WS_URL=${REACT_APP_WS_URL} \
    REACT_APP_PARENT_APP_ORIGIN=${REACT_APP_PARENT_APP_ORIGIN} \
    REACT_APP_PARENT_POST_MESSAGE_ALLOWED_ORIGINS=${REACT_APP_PARENT_POST_MESSAGE_ALLOWED_ORIGINS}

RUN npm run build && node scripts/precompress.mjs

FROM nginx:stable-alpine

ENV BOT_API_PROXY_URL=https://webhook.bot.innoprog.ru \
    BOT_API_PROXY_HOST=webhook.bot.innoprog.ru \
    CODE_RUNNER_API_PROXY_URL=https://api.innoprog.ru \
    CODE_RUNNER_API_PROXY_HOST=api.innoprog.ru

# Keep one generation of public Vite assets outside the current document
# root. Copying only assets prevents recursive growth and stale HTML.
RUN --mount=type=bind,from=previous,source=/usr/share/nginx/html,target=/previous \
    mkdir -p /opt/previous && \
    if [ -d /previous/assets ]; then cp -R /previous/assets /opt/previous/; fi

COPY --from=build /app/dist /usr/share/nginx/html
COPY nginx.conf.template /etc/nginx/templates/default.conf.template

# Keep the image runnable as nginx outside Compose as well. Compose overlays
# these runtime-only paths with private tmpfs mounts for a read-only rootfs.
RUN mkdir -p /var/cache/nginx /etc/nginx/conf.d \
    && touch /run/nginx.pid \
    && chown -R 101:101 /var/cache/nginx /etc/nginx/conf.d \
    && chown 101:101 /run/nginx.pid

USER 101:101

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
