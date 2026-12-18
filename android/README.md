# Captura no Android

App que lê as notificações dos bancos no celular e manda para o Mammonita. Só captura os apps
ativos em `app_origem`; guarda tudo no celular antes de enviar e reenvia quando volta a internet.

## Compilar

Precisa do JDK 21 e do SDK do Android (plataforma 36). Crie `android/local.properties` (fica fora
do git) com:

```properties
sdk.dir=/caminho/do/Android/Sdk
mammonita.supabase.url=https://<ref-do-projeto>.supabase.co
```

O app só aceita pareamento com esse endereço. Depois:

```bash
./gradlew testDebugUnitTest assembleRelease
```

## Instalar no celular

Com a depuração USB ligada:

```bash
adb install -r app/build/outputs/apk/release/app-release.apk
```

No celular, abra o app e siga a tela: pareie pela tela Celular do app web (no navegador do próprio
celular), libere o acesso às notificações e tire a restrição de bateria. Se o Android bloquear o
acesso por ser "configuração restrita", libere em Informações do app → ⋮ → Permitir configurações
restritas.
