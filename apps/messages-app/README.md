# Demo: Message Domain Events with Kafka

This local proof of concept (POC) adds Kafka to the asynchronous message flow
without replacing Azure Functions or their work queues. It covers message
creation, processing, notification handoff, and read and archive events.

## 1. Context: Original Flow and Problem

`CreateMessage` in `messages-app` stores the data needed for processing and
writes directly to the Azure input queue. `ProcessMessage` in `services-func`
reads from that queue, updates the message status, and writes directly to
the queue that triggers `CreateNotification` only if processing succeeds.
Rejected or failed messages do not enter the notification queue. The
diagram uses the queue names from the local demo.

```mermaid
flowchart LR
    Create["messages-app: CreateMessage"] --> CQ["Azure Queue: message-created"]
    CQ --> Process["services-func: ProcessMessage"]
    Process -->|"Success"| PQ["Azure Queue: message-processed"]
    PQ --> Notify["services-func: CreateNotification"]
    CQ -->|"Attempts exhausted"| Poison["Azure Queue: message-created-poison"]
    Poison --> Failed["services-func: OnFailedProcessMessage"]
```

An Azure queue can serve multiple workers, but they **compete for the same
work**. Adding a reader does not give each system a copy of every event. If
notifications and analytics both need to react to message processing, for
example, the producer must fan out the work explicitly. With Kafka, each
system can read the same topic in an **independent consumer group** without
changing the producer. Azure queues still trigger the Functions and preserve
the existing retry and poison queue behavior.

## 2. POC Architecture

```mermaid
flowchart LR
    Create["messages-app: CreateMessage"] --> CT["Kafka topic: message-created"]
    CT --> CB["messages-app: creation bridge"]
    CB --> CQ["Azure Queue: message-created"]
    CQ --> Process["services-func: ProcessMessage"]
    Process -->|"PROCESSED or REJECTED"| PT["Kafka topic: message-processed"]
    Process -->|"Stores the notification payload"| Blob["Azurite Blob: processing-message"]
    CQ -->|"5 attempts exhausted"| Poison["Azure Queue: message-created-poison"]
    Poison --> Failed["services-func: OnFailedProcessMessage"]
    Failed -->|"FAILED"| PT
    PT --> PB["messages-app: notification bridge"]
    Blob -->|"Payload for PROCESSED"| PB
    PB -->|"PROCESSED v2 only"| PQ["Azure Queue: message-processed"]
    PQ --> Notify["services-func: CreateNotification"]
    classDef kafka fill:#5b3f90,stroke:#41296b,color:#fff
    class CT,PT kafka
```

1. **Creation:** `CreateMessage` publishes `message-created`. The
   `messages-app-message-created-queue` group forwards work to the Azure
   queue of the same name without changing the Function's input payload.
2. **Processing:** `ProcessMessage` publishes `PROCESSED` or `REJECTED`
   after saving the outcome. Once Azure exhausts the processing attempts,
   `OnFailedProcessMessage` saves the terminal status and publishes `FAILED`.
3. **Notifications:** for `PROCESSED`, `ProcessMessage` stores the payload
   expected by `CreateNotification` in Azurite as
   `notifications/<messageId>.json` before publishing. The Kafka event
   carries the reference, not the profile. The
   `messages-app-message-processed-queue` group reads the blob and forwards
   the original payload to the queue. It commits the offset after enqueueing.
   For `REJECTED`, `FAILED`, and phase 2 v1 records, it commits without
   enqueueing anything.
4. **Read and archive events:** once `UpdateMessageStatus` saves a transition
   from `false` to `true`, it publishes to `message-read`, `message-archived`,
   or both. Each event carries only `messageId` and `schemaVersion`. Repeated
   updates, transitions to `false`, and failed saves emit no corresponding
   events. These topics have no application consumers or Azure queues.

**This is a local demo, not a production configuration.** Production and
local runs without Kafka keep the direct Azure Queue flow. There is no audit
consumer. Outcome publishing is best effort: a failure after saving the
status does not roll it back or fall back to the queue. If a blob read or
queue write fails, the bridge stops without committing the offset. If it
stops between enqueueing and committing, it may enqueue a duplicate on
restart. Bridge retries, deduplication, and an outbox are out of scope.

## 3. Local Demo: Setup and Verification

### Set Up the Stack

Use the monorepo's [Compose file](../../compose.yml), the Node and pnpm
versions listed in the [root README](../../README.md), and Azure Functions
Core Tools v4. If the stack is not running, start it from the repository root:

```bash
docker compose up -d --build azurite-setup cosmos-setup kafka-ui \
  mock-server-apim mock-server-services-cms mock-server-pagopa-ecommerce
docker compose logs azurite-setup cosmos-setup
pnpm build
```

Wait for both setup jobs to finish. On this branch, Compose loads
`eventhubs-emulator-poc.json` by default, with no root `.env` required. This
file replaces the legacy ETL topics `messages` and `message-status` with
`message-read` and `message-archived` to stay within the emulator's 10-topic
limit.

To switch an already running stack to the POC configuration, recreate only
the broker with the command below. **Recreating the broker clears its Kafka
records.** Kafka UI stays on port `8002`; do not recreate the broker between
tests.

```bash
docker compose up -d --no-deps eventhubs
```

For legacy ETL tests, select the unchanged `eventhubs-emulator.json` with
`EVENTHUBS_EMULATOR_CONFIG=./eventhubs-emulator.json` on your Compose `up`
commands. Switching configurations recreates the same broker.

### Configure and Start the Applications

Run both applications on the host in separate terminals so you can see their
logs. Set these values in the `messages-app` `.env` and under `Values` in
`services-func`'s `local.settings.json`. No shell exports are needed.

| Setting                             | Local value                                                                                                                        |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `LOCAL_KAFKA_BROKER`                | `127.0.0.1:9092`                                                                                                                   |
| `LOCAL_KAFKA_CONNECTION_STRING`     | `Endpoint=sb://localhost;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=SAS_KEY_VALUE;UseDevelopmentEmulator=true;` |
| `MESSAGE_CREATED_QUEUE_NAME`        | `message-created` (not `message-created-v2`)                                                                                       |
| `MESSAGE_PROCESSED_QUEUE_NAME`      | `message-processed`                                                                                                                |
| `PROCESSING_MESSAGE_CONTAINER_NAME` | `processing-message`                                                                                                               |

- **`messages-app`:** set `NODE_ENV=development` and
  `COMMON_COSMOS_DATABASE_NAME=io-messages`. In
  `COMMON_COSMOS_CONNECTION_STRING`, use the local endpoint
  `http://127.0.0.1:8081` and the emulator key from `compose.yml`. Use
  `UseDevelopmentStorage=true` for `COMMON_STORAGE_ACCOUNT_CONNECTION_STRING`
  and `COMMUNICATION_STORAGE_ACCOUNT_CONNECTION_STRING`. Set
  `MESSAGE_CONTENT_CONTAINER_NAME=message-content`.
- **`services-func`:** start from
  [local.settings.json.example](../services-func/local.settings.json.example).
  Set `COSMOSDB_URI=http://127.0.0.1:8081`, `COSMOSDB_NAME=io-messages`, and
  the same emulator key. Use `UseDevelopmentStorage=true` for
  `AzureWebJobsStorage`, `IO_COM_STORAGE`, `IO_COM_STORAGE_CONNECTION_STRING`,
  and `MESSAGE_CONTENT_STORAGE_CONNECTION_STRING`. Set
  `MESSAGE_CONTAINER_NAME=message-content`. Check that Cosmos has the test
  profiles. If `services-preferences` is missing, create it in the local
  `io-messages` database with partition key `/fiscalCode`: processing an
  `AUTO` profile queries this container even if the user has no preferences
  for the service. To stop the demo after notification creation without
  sending emails or webhooks, set `AzureWebJobs.EmailNotification.Disabled`
  and `AzureWebJobs.WebhookNotification.Disabled` to `"true"` and leave
  `CreateNotification` enabled.

> **Cosmos prerequisite:** the legacy `services-func` models require `_self`
> in returned documents. Some versions of the vNext emulator omit it. The
> end-to-end test used a temporary workaround outside this branch, scoped to
> the local database. Without a compatible endpoint or that workaround, the
> test may fail when reading data even if Kafka and the queues are working.

```bash
# Terminal 1
pnpm --filter messages-app dev

# Terminal 2
pnpm --filter services-func start
```

### Run the Demo with Bruno

1. Open [CreateGenericMessage.bru](../../bruno/messages-app/CreateGenericMessage.bru)
   with the `Development` environment. Set `messages_app_base_url` to the
   URL of the app running on the host (for example, `http://localhost:3000`)
   and use the synthetic recipient `LVTEST00A00A200X`. Send the request and
   copy the `id` from the `201 Created` response.
2. Open [message-created](http://localhost:8002/ui/clusters/local/topics/message-created/messages)
   and [message-processed](http://localhost:8002/ui/clusters/local/topics/message-processed/messages)
   in Kafka UI. Find the same `messageId` in both topics. The first shows
   the creation event; the second shows `PROCESSED` and the blob reference.
   A `201` alone does not prove the request went through Kafka.
3. Check the `services-func` terminal for `ProcessMessage` and
   `CreateNotification` invocations, then find the record with the same
   `messageId` in the Cosmos `notifications` container. If the Azure
   `message-processed` queue looks empty, `CreateNotification` may have
   already consumed the message.
4. Repeat with a valid synthetic recipient that has no local profile.
   Expect `REJECTED` (`USER_NOT_FOUND`) in Kafka and no notification for
   that ID. In the POC failure test, making the processing blob unavailable
   exhausted all five Azure attempts. `OnFailedProcessMessage` then
   published `FAILED` without creating a notification.

To test status events, open
[UpsertMessageStatus.bru](../../bruno/messages-app/UpsertMessageStatus.bru).
Replace the URL's message ID with the ID from the creation step and use an
`x-user` fixture that matches the recipient. Start with unread, unarchived
messages: send `{"change_type":"reading","is_read":true}` for read,
`{"change_type":"archiving","is_archived":true}` for archive, and use a
fresh message with
`{"change_type":"bulk","is_read":true,"is_archived":true}` to verify both
events in one request. Find the IDs in [message-read](http://localhost:8002/ui/clusters/local/topics/message-read/messages)
and [message-archived](http://localhost:8002/ui/clusters/local/topics/message-archived/messages).
Repeat a request and verify that no new event appears for unchanged flags.

## 4. From Course to Practice

I built this POC after taking
[_Apache Kafka for Beginners - Learn Kafka by Hands-On_](https://www.udemy.com/course/apache-kafka-deep-dive-hands-on-using-javabuilt-in-scripts/),
to apply the course concepts to a real workflow in this repository. The
course uses Java for its exercises; this demo uses KafkaJS for its producers
and consumers.

| Course concept                        | How the demo applies it                                                                                                                                                                 |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Topics and partitions                 | The four message domain events use separate topics, each with two partitions in the emulator.                                                                                           |
| Keys and ordering                     | Producers use `messageId` as the key. Ordering is per partition, not global or guaranteed across topics.                                                                                |
| Producers and acknowledgments         | Publishers use `acks: -1`. This controls Kafka acknowledgments; it does not make writes across Cosmos, Azurite, and Kafka atomic.                                                       |
| Consumer groups                       | Each bridge has its own group. Another system could read the same topic in a separate group without taking events away from the bridge. The demo does not add that extra consumer.      |
| Offsets, manual commits, and replay   | The bridges commit the next offset after writing to Azure Queue or deciding that a record should be skipped. Consuming a record does not remove it from the topic.                      |
| Duplicates and at-least-once delivery | The Kafka-to-Azure Queue handoff can deliver a duplicate if enqueueing succeeds but committing the offset fails. This is not an end-to-end delivery guarantee or exactly-once delivery. |
