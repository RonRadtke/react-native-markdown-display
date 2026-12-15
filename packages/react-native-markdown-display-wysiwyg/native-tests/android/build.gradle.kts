// React Native 0.84.1 pins AGP 8.12.0 / Kotlin 2.1.20; raised to AGP 8.13.2 / Kotlin 2.3.0 here because
// Paparazzi 2.0.0-alpha05 brings them.
plugins {
    id("com.android.library") version "8.13.2" apply false
    id("org.jetbrains.kotlin.android") version "2.3.0" apply false
    id("app.cash.paparazzi") version "2.0.0-alpha05" apply false
}
