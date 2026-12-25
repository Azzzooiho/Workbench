# SPDX-License-Identifier: AGPL-3.0-or-later
SHELL := /bin/bash
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null | sed 's/^v//')

.PHONY: all web build deb test lint dev browser licenses

all: web build

web:
	npm --prefix web run build

build:
	CGO_ENABLED=0 go build -trimpath -ldflags '-s -w -X main.version=$(VERSION)' -o bin/workbench ./cmd/workbench

bin/speech: packaging/speech.sh
	packaging/speech.sh bin/speech

deb: build bin/speech
	packaging/build-deb.sh "$(VERSION)"

test:
	go test -race ./...
	npm --prefix web test

lint:
	golangci-lint run
	npm --prefix web run lint

## browser: click through the real program in a real browser
browser: all
	node test/browser/run.mjs

dev: build
	WORKBENCH_DATA=$(CURDIR)/dev-data ./bin/workbench serve

## licenses: write THIRD-PARTY.md again
licenses:
	node packaging/licenses.mjs
