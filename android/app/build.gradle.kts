plugins {
    id("com.android.application")
}

android {
    namespace = "com.fc.screen"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.fc.screen"
        minSdk = 21
        targetSdk = 33
        versionCode = 1
        versionName = "1.0"
    }

    buildTypes {
        debug {
            // 用 debug 包直接装机验证，不必先配签名
            applicationIdSuffix = ".debug"
        }
        release {
            isMinifyEnabled = false
            // 未配置签名时，Android Studio 会提示；验证阶段先用 debug 包
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

// 刻意不声明任何 dependencies：
// WebView / HttpURLConnection / org.json 全部来自 Android 平台，
// 因此除了 Android SDK 本身，编译时不需要额外下载第三方库。
