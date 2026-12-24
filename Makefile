
# ==========================================
# Android configuration
# ==========================================

.PHONY: android android-apk android-emulator android-install
.PHONY: install down logs clean

ANDROID_SDK_ROOT ?= $(HOME)/goinfre/Android/Sdk
ANDROID_AVD ?= Medium_Phone_API_37.0
ANDROID_API_URL ?= http://10.0.2.2:8000

ADB := $(ANDROID_SDK_ROOT)/platform-tools/adb
EMULATOR := $(ANDROID_SDK_ROOT)/emulator/emulator
APK := App/app/build/outputs/apk/debug/app-debug.apk


# ==========================================
# Main Android workflow
# ==========================================

android:
	@echo "=================================="
	@echo " Updating API configuration"
	@echo "=================================="
	chmod +x run-android.sh
	./run-android.sh

	@echo "=================================="
	@echo " Installing dependencies"
	@echo "=================================="
	$(MAKE) install

	@echo "=================================="
	@echo " Starting Docker services"
	@echo "=================================="
	docker compose up -d --build --wait

	@echo "=================================="
	@echo " Building and launching Android"
	@echo "=================================="
	$(MAKE) android-install ANDROID_API_URL=$(ANDROID_API_URL)


# ==========================================
# Android APK
# ==========================================

android-apk:
	cd App && bash ./gradlew assembleDebug \
		-PAPI_BASE_URL=$(ANDROID_API_URL)


# ==========================================
# Android emulator
# ==========================================

android-emulator:
	@if ! "$(ADB)" devices | grep -q '^emulator-.*device$$'; then \
		echo "Starting Android emulator..."; \
		nohup "$(EMULATOR)" -avd "$(ANDROID_AVD)" \
			>/tmp/musicroom-emulator.log 2>&1 & \
	fi

	@echo "Waiting for emulator..."

	@until "$(ADB)" devices | grep -q '^emulator-.*device$$'; do \
		sleep 2; \
	done

	@DEVICE=$$($(ADB) devices | awk '/^emulator-.*device$$/ {print $$1; exit}'); \
		"$(ADB)" -s "$$DEVICE" wait-for-device; \
		until [ "$$($(ADB) -s "$$DEVICE" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do \
			sleep 2; \
		done

	@echo "Emulator is ready!"


# ==========================================
# Install and launch application
# ==========================================

android-install: android-apk android-emulator
	@DEVICE=$$($(ADB) devices | awk '/^emulator-.*device$$/ {print $$1; exit}'); \
		echo "Installing APK on $$DEVICE..."; \
		"$(ADB)" -s "$$DEVICE" install -r "$(APK)" && \
		"$(ADB)" -s "$$DEVICE" shell monkey \
			-p com.example.musicroom \
			-c android.intent.category.LAUNCHER 1

	@echo "Music Room launched successfully!"
	@echo "APK: $(APK)"


# ==========================================
# Dependencies
# ==========================================

install: .env
	cd Backend-Nest && npm ci
	cd web && npm ci


# ==========================================
# Docker
# ==========================================

down:
	docker compose down

logs:
	docker compose logs -f

logs-backend:
	docker compose logs -f backend
up:
	@echo "=================================="
	@echo " Starting Docker services"
	@echo "=================================="
	docker compose up -d --build --wait

# ==========================================
# Cleanup
# ==========================================

clean:
	rm -rf App/app/build
	rm -rf App/app/.gradle
