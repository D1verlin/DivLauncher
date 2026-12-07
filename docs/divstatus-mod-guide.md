# Инструкция по сборке и публикации серверного мода `DivStatus` под новые версии

Эта инструкция описывает, как быстро собрать серверный мод `DivStatus` под новую версию Minecraft / загрузчик (`neoforge`, `forge`, `fabric`), загрузить `.jar` на R2 и обновить `manifest.json`, чтобы админ-панель DivLauncher автоматически предложила его скачать.

---

## 1. Единый контракт (одинаковый для всех версий и загрузчиков)

### 1.1. Конфиг на сервере: `config/divstatus-server.toml`
Мод должен автоматически создавать этот файл при первом запуске сервера, если его нет:
```toml
endpoint = "https://mcauth.diverlin.ru/api/server-status/report"
packId = "createnew"
token = ""
intervalSeconds = 15
```
- Если `token` пустой — залогировать одно предупреждение и не отправлять запросы.
- Минимальный интервал: `5` секунд (по умолчанию `15`).

### 1.2. HTTP-запрос на бэкенд
- **Метод и URL**: `POST <endpoint>` (по умолчанию `https://mcauth.diverlin.ru/api/server-status/report`)
- **Заголовки**:
  - `Content-Type: application/json`
  - `Authorization: Bearer <token>`
- **Тело JSON**:
  ```json
  {
    "packId": "createnew",
    "playersOnline": 3,
    "maxPlayers": 20,
    "tps": 20.0,
    "mspt": 11.42,
    "players": [
      { "name": "Diverlin", "uuid": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" }
    ]
  }
  ```
- **Требования к реализации**:
  - **Только серверная сторона**: клиенты без мода должны свободно заходить (`displayTest = "IGNORE_ALL_VERSION"` в NeoForge/Forge, `environment = "server"` в `fabric.mod.json`).
  - **Нулевые внешние зависимости**: использовать встроенный `HttpsURLConnection` / `HttpURLConnection` (без внешних библиотек), таймаут подключения `5s`, чтения `8s`, фоновый daemon-поток (никогда не блокировать tick thread!).
  - **IPv4-first для HTTPS/HTTP**: всегда использовать кастомный IPv4-first `SSLSocketFactory` (`HttpsURLConnection`, выбор первого `Inet4Address` с сохранением TLS SNI и проверки сертификата), чтобы Pterodactyl/Docker-хосты со сломанным IPv6 работали без JVM-флагов (`-Djava.net.preferIPv4Stack=true`).
  - **Снятие метрик на tick thread** (`server.execute(...)`):
    - **MC 1.20.4+ (NeoForge 1.21.1 / Fabric 1.21.x)**: `server.getTickTimesNanos()` (`long[]`) → среднее по ненулевым элементам `/ 1_000_000.0` = `mspt`, `tps = Math.min(20.0, 1000.0 / Math.max(mspt, 1e-6))`.
    - **MC 1.16.5 – 1.20.1 (Forge / Fabric)**: `server.tickTimes` (`long[]`, в наносекундах) или `server.getAverageTickTime()` (уже в мс!).
    - Список игроков: `server.getPlayerList().getPlayers()` → `p.getGameProfile().getName()` и `p.getUUID().toString()`.
  - **Остановка**: корректно останавливать `ScheduledExecutorService` при остановке сервера (`ServerStoppingEvent` / `ServerLifecycleEvents.SERVER_STOPPING`).

---

## 2. Структура проекта и сборка на этой машине

- Все исходники хранятся в `mods/divstatus-<loader>-<mcVersion>/`.
- Эталонный рабочий проект: [mods/divstatus-neoforge-1.21.1](file:///c:/Users/Lenovo/Desktop/Projects/DivLauncher/mods/divstatus-neoforge-1.21.1) (`DivStatusMod.java`, `DivStatusConfig.java`, `StatusReporter.java`).
- **Важно про Java на этой машине**:
  - Системная `java` по умолчанию — JDK 26 (Gradle 8.x на ней падает).
  - Перед запуском `./gradlew.bat build --no-daemon` обязательно выставлять:
    ```powershell
    $env:JAVA_HOME = "C:\Users\Lenovo\.jdks\corretto-22.0.2"
    # или для старых Gradle / MC 1.18-1.20.1:
    # $env:JAVA_HOME = "C:\Program Files\Java\jdk-17"
    ```
  - В `settings.gradle` подключать `id 'org.gradle.toolchains.foojay-resolver-convention' version '0.8.0'`, чтобы Gradle сам подтягивал нужный JDK (17 или 21).
- **Плагины Gradle по загрузчикам**:
  - **NeoForge 1.21.x**: `net.neoforged.moddev` (`2.0.78`), Java 21.
  - **Fabric 1.20.x / 1.21.x**: `fabric-loom` (`1.7+` / `1.9+`), `environment: "server"` в `fabric.mod.json`.
  - **Forge 1.19.2 / 1.20.1**: `net.minecraftforge.gradle` (`6.0.+`), `displayTest = "IGNORE_ALL_VERSION"` в `mods.toml`, Java 17.
- **Именование итогового JAR**: `divstatus-<loader>-<mcVersion>-<modVersion>.jar` (например, `divstatus-fabric-1.20.1-1.0.0.jar`).

---

## 3. Загрузка на R2 и обновление `manifest.json`

### 3.1. Пути в бакете `minecraft` (публичный URL `https://mc.diverlin.ru`)
- JAR-файлы: `DivLauncher/server-mods/divstatus/divstatus-<loader>-<mcVersion>-<modVersion>.jar`
- Манифест: `DivLauncher/server-mods/divstatus/manifest.json`

### 3.2. Формат `manifest.json`
```json
{
  "version": 1,
  "mods": [
    {
      "mcVersion": "1.21.1",
      "loader": "neoforge",
      "modVersion": "1.0.0",
      "fileName": "divstatus-neoforge-1.21.1-1.0.0.jar",
      "url": "https://mc.diverlin.ru/DivLauncher/server-mods/divstatus/divstatus-neoforge-1.21.1-1.0.0.jar",
      "size": 14799,
      "sha256": "..."
    }
  ]
}
```
> Поле `loader` всегда в нижнем регистре: `"neoforge"`, `"forge"`, `"fabric"`.

### 3.3. Чеклист публикации новой версии
1. Собрать `.jar` через `./gradlew.bat build --no-daemon` и проверить наличие `META-INF/neoforge.mods.toml` / `META-INF/mods.toml` / `fabric.mod.json` и `.class`-файлов.
2. Посчитать `size` и `sha256` собранного `.jar`.
3. Скачать текущий `https://mc.diverlin.ru/DivLauncher/server-mods/divstatus/manifest.json` (чтобы **не затереть** уже существующие версии!), обновить/добавить запись по ключу `(mcVersion, loader)`.
4. Залить `.jar` (`ContentType: 'application/java-archive'`) и обновлённый `manifest.json` (`ContentType: 'application/json'`, `CacheControl: 'no-cache'`) на R2 используя `.env` (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, обязательно с `requestChecksumCalculation: 'WHEN_REQUIRED'` и `responseChecksumValidation: 'WHEN_REQUIRED'`).
5. Проверить HTTP 200 для нового `.jar` и `manifest.json` — админ-панель подхватит новую версию сразу без обновления лаунчера.
