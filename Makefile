SHELL := /bin/sh
-include deploy/local.env
SSH := ssh -i $(DEPLOY_KEY) -o BatchMode=yes
COMMIT = $(shell git rev-parse HEAD)
DASHES := $(shell printf '\342\200\223\|\342\200\224')

.PHONY: check typecheck test check-text build dev demo screenshots deploy

check: typecheck test check-text
	@echo "make check: all passed"

typecheck:
	npm run --silent typecheck

test:
	npm test --silent

check-text:
	@if grep -rn '$(DASHES)' src client static/ledger.css; then echo "en or em dash found in source"; exit 1; fi
	@if grep -rnE '^\s*(//|/\*|\*|#[^!])|\s//\s|<!--|^\s*-- ' src client test scripts static/ledger.css migrations deploy Dockerfile build.sh; then \
	  echo "comment found"; exit 1; fi
	@echo "no dashes or comments in source"

build:
	npm run build

dev:
	npm run dev

demo:
	DATABASE_URL=postgres://localhost:5432/ledger_demo npm run demo:seed

screenshots:
	npm run screenshots

deploy:
	@test -n "$(DEPLOY_HOST)" -a -n "$(DEPLOY_KEY)" -a -n "$(LEDGER_HOST_IP)" -a -n "$(LEDGER_DATA_DIR)" || { echo "copy deploy/local.env.example to deploy/local.env and fill it in"; exit 1; }
	@test -n "$(LEDGER_SUDO_FILE)" || { echo "set LEDGER_SUDO_FILE to the file holding the remote sudo password"; exit 1; }
	@git diff --quiet HEAD || { echo "commit your changes before deploying"; exit 1; }
	git archive --format=tar HEAD | $(SSH) $(DEPLOY_HOST) 'mkdir -p ~/ledger-releases/$(COMMIT) && tar -x -C ~/ledger-releases/$(COMMIT)'
	$(SSH) $(DEPLOY_HOST) 'cd ~/ledger-releases/$(COMMIT) && sudo -S -p "" ./build.sh $(LEDGER_HOST_IP) $(LEDGER_DATA_DIR)' < "$(LEDGER_SUDO_FILE)"
