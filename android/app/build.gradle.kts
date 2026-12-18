import java.util.Properties

plugins {
    id("com.android.application")
}

// Endereço do Supabase do Mammonita, lido do local.properties (fora do git). O app
// só aceita pareamento com este endereço: um link de outro servidor é recusado.
val locais = Properties().apply {
    val arquivo = rootProject.file("local.properties")
    if (arquivo.exists()) arquivo.inputStream().use { load(it) }
}
val urlDoSupabase: String = locais.getProperty("mammonita.supabase.url").orEmpty().trimEnd('/')

android {
    namespace = "app.mammonita.captura"
    compileSdk = 36

    defaultConfig {
        applicationId = "app.mammonita.captura"
        minSdk = 31
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        buildConfigField("String", "URL_SUPABASE", "\"$urlDoSupabase\"")
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // App pessoal, instalado por ADB: assina com a chave de debug local, mas sem
            // ser depurável (o adb não lê o token guardado no celular).
            signingConfig = signingConfigs.getByName("debug")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.work:work-runtime:2.12.0")

    testImplementation("junit:junit:4.13.2")
    // O org.json do android.jar é só assinatura nos testes da JVM.
    testImplementation("org.json:json:20261213")
}
