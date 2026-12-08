# ==========================================
# AQI Monitoring System - Docker Automation
# ==========================================

DOCKER_ID := pwnnanaware

BACKEND := aqi-backend
FRONTEND := aqi-frontend

VERSION := v1
LATEST := latest

COMPOSE = docker compose

.DEFAULT_GOAL := help

.PHONY: help login build build-backend build-frontend push pull up down ps logs clean

# ==========================================
# HELP
# ==========================================

help:
	@echo "AQI Docker Automation Commands"
	@echo ""
	@echo "Docker Hub:"
	@echo "  make login"
	@echo ""
	@echo "Build:"
	@echo "  make build"
	@echo "  make build-backend"
	@echo "  make build-frontend"
	@echo ""
	@echo "Push:"
	@echo "  make push"
	@echo ""
	@echo "Pull:"
	@echo "  make pull"
	@echo ""
	@echo "Docker Compose:"
	@echo "  make up"
	@echo "  make down"
	@echo "  make ps"
	@echo "  make logs"

# ==========================================
# DOCKER HUB LOGIN
# ==========================================

login:
	docker login

# ==========================================
# BUILD IMAGES
# ==========================================

build: build-backend build-frontend

build-backend:
	docker build -t $(BACKEND):$(VERSION) -f Dockerfile .

build-frontend:
	docker build -t $(FRONTEND):$(VERSION) -f dashboard/Dockerfile ./dashboard

# ==========================================
# PUSH IMAGES
# ==========================================

push:
	docker tag $(BACKEND):$(VERSION) $(DOCKER_ID)/$(BACKEND):$(VERSION)
	docker tag $(BACKEND):$(VERSION) $(DOCKER_ID)/$(BACKEND):$(LATEST)

	docker push $(DOCKER_ID)/$(BACKEND):$(VERSION)
	docker push $(DOCKER_ID)/$(BACKEND):$(LATEST)

	docker tag $(FRONTEND):$(VERSION) $(DOCKER_ID)/$(FRONTEND):$(VERSION)
	docker tag $(FRONTEND):$(VERSION) $(DOCKER_ID)/$(FRONTEND):$(LATEST)

	docker push $(DOCKER_ID)/$(FRONTEND):$(VERSION)
	docker push $(DOCKER_ID)/$(FRONTEND):$(LATEST)

# ==========================================
# PULL IMAGES
# ==========================================

pull:
	docker pull $(DOCKER_ID)/$(BACKEND):$(VERSION)
	docker pull $(DOCKER_ID)/$(FRONTEND):$(VERSION)

# ==========================================
# DOCKER COMPOSE
# ==========================================

up:
	$(COMPOSE) up -d

down:
	$(COMPOSE) down

ps:
	$(COMPOSE) ps

logs:
	$(COMPOSE) logs -f

# ==========================================
# CLEANUP
# ==========================================

clean:
	docker image prune -f