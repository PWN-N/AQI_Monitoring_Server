FROM jenkins/jenkins:lts

USER root

RUN apt-get update && \
    apt-get install -y \
    docker.io \
    git \
    openssh-client \
    && rm -rf /var/lib/apt/lists/*

USER jenkins
