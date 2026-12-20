FROM ubuntu:24.04
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    clangd-18 g++ openjdk-21-jdk-headless ca-certificates && rm -rf /var/lib/apt/lists/*
ADD --checksum=sha256:3d68c0e0fbf08f852f72188934cc6803cc88bb07a1824dddf11392b7cf4bb3b1 https://download.eclipse.org/jdtls/milestones/1.53.0/jdt-language-server-1.53.0-202511192211.tar.gz /jdt.tar.gz
RUN mkdir /opt/jdt && tar xzf /jdt.tar.gz -C /opt/jdt && rm /jdt.tar.gz
COPY start.sh /start.sh
USER 1000:1000
ENV HOME=/tmp
ENTRYPOINT ["/usr/bin/timeout","-k","3","3600","sh","/start.sh"]
