# MT5 and TradingView to Telegram signal broadcaster

Self-hosted broadcaster that posts MT5 trade events and TradingView alerts into a Telegram channel. One MIT-licensed MQL5 Expert Advisor, one dependency-free Node relay, one optional n8n workflow. No account, no vendor, no phone session.

```text
MT5 Expert Advisor  ─┐
TradingView alert   ─┼─▶  relay (Node, no dependencies)  ─▶  Telegram sendMessage
n8n webhook         ─┘                     └─▶  optional second webhook
```

## What it is

This is a signal broadcaster, not a signal copier. The Expert Advisor runs on your own MetaTrader 5 terminal, watches its trade transactions, and posts one JSON message per entry and per close to a relay you host. The relay checks the payload, formats it, and calls the Telegram Bot API. Alongside it, the same relay accepts TradingView alerts at `POST /tradingview`, and an importable n8n workflow does the same job if you already run n8n.

It suits a trader who runs signals out of MT5 or TradingView and wants the alerts in a Telegram channel without paying a signal-copier service, and a channel owner who wants the alert text to be theirs.

Everything here is MIT licensed. The relay has no dependencies, stores nothing, and keeps no database.

## What is in the repository

| Path | What it does |
| --- | --- |
| `mt5/TelegramSignalSender.mq5` | Expert Advisor: broadcasts entries and closes through `WebRequest` |
| `relay/src/` | HTTP relay: validation, HTML formatting, Telegram call, optional forward webhook |
| `relay/test/` | 52 tests: formatting, validation, a real HTTP end-to-end path, EA static checks, workflow checks |
| `relay/Dockerfile`, `relay/docker-compose.yml` | Container build for the relay |
| `n8n/tradingview-to-telegram.json` | Importable n8n workflow: webhook, formatter, Telegram request |
| `examples/` | Ready TradingView alert messages |

## Quick start

### 1. Create the bot and get the chat id

Open [@BotFather](https://t.me/BotFather), send `/newbot`, and keep the token it answers with. Add the bot to your channel as an administrator with the "Post Messages" permission. For a channel, the chat id is the `-100...` number; if you do not know it, post a message in the channel and read `https://api.telegram.org/bot<TOKEN>/getUpdates`.

### 2. Run the relay

```bash
cp relay/.env.example relay/.env
# set TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID and RELAY_TOKEN in relay/.env
cd relay && docker compose up -d --build
```

Or without Docker, on Node 22 or newer:

```bash
cd relay
npm test           # 52 tests, no network and no token needed
npm start
```

The relay listens on port 8080, and `GET /health` answers `{"ok":true}`.

### 3. Send a test signal

```bash
curl -X POST http://localhost:8080/signal \
  -H 'content-type: application/json' \
  -H "x-relay-token: $RELAY_TOKEN" \
  -d '{"type":"entry","symbol":"XAUUSD","side":"buy","entry":"2345.12","sl":"2330.00","tp":["2370.00","2395.00"]}'
```

The channel receives:

```text
BUY XAUUSD @ 2345.12
SL 2330.00
TP1 2370.00
TP2 2395.00
```

A wrong token answers 401. A missing field answers 400 with the field named, for example `entry price is required for an entry signal`.

### 4. MT5: install the Expert Advisor

1. Copy `mt5/TelegramSignalSender.mq5` into `MQL5/Experts/` (File, Open Data Folder) and compile it in MetaEditor.
2. In MT5 open Tools, Options, Expert Advisors and tick "Allow WebRequest for listed URL", then add the relay URL exactly as you will enter it below. Without this, `WebRequest` returns -1 and the EA prints that error.
3. Attach the EA to any chart and set the inputs:

| Input | Meaning |
| --- | --- |
| `InpRelayUrl` | Relay endpoint, for example `https://signals.example.com/signal` |
| `InpRelayToken` | The same value as `RELAY_TOKEN` in the relay |
| `InpOnEntry`, `InpOnClose` | Which events to broadcast |
| `InpSymbols` | Semicolon list such as `XAUUSD;EURUSD;GBPUSD`; empty means every symbol |
| `InpMagic` | Only this magic number, or -1 for every trade on the account |
| `InpLabel` | Optional name printed at the end of each message |
| `InpSendTestOnStart` | Posts a notice when the EA loads, useful for a first check |
| `InpDryRun` | Prints the JSON in the Experts tab instead of sending it |

The EA reacts to `OnTradeTransaction`, so it posts when a deal is executed, not on every tick. It reads stop loss, take profit and volume from the position, and on close it prices the entry as the volume weighted average of the position's entry deals.

Two limits worth knowing before you attach it: `WebRequest` does not work in the Strategy Tester, and a position filled in several parts posts one message per fill.

### 5. TradingView: paste the alert message

Create an alert, open the Notifications tab, tick "Webhook URL" and enter `https://signals.example.com/tradingview`. In the message box paste a JSON object. TradingView replaces the placeholders before it sends:

```json
{"type":"entry","symbol":"{{ticker}}","side":"{{strategy.order.action}}","entry":"{{close}}","sl":"2330.00","tp":"2370.00"}
```

`{{ticker}}` can widen the symbol to `OANDA:XAUUSD`; the relay accepts the market prefix and prints it as it arrives. For stop and target values from your Pine script, build the whole JSON in `alert()` with `str.tostring()` so the levels travel as text.

The same relay accepts the raw text body, so you do not need to send `application/json`.

### 6. n8n instead of the relay

Import `n8n/tradingview-to-telegram.json` into n8n, set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in the n8n environment, and activate the workflow. Its webhook path is `/webhook/tradingview-signal`. The Code node validates the type and escapes HTML; the HTTP Request node calls `sendMessage` with `parse_mode: HTML`.

## The signal format

One flat JSON object per message. Only `type` is always required.

| Field | Type | Notes |
| --- | --- | --- |
| `type` | string | `entry`, `update`, `close`, `sl_hit`, `tp_hit`, `notice`. Aliases accepted: `open`, `exit`, `closed`, `tp`, `sl` |
| `symbol` | string | Required except for `notice`. Up to 24 characters: letters, digits, `.` `_` `#` `/` `:` |
| `side` | string | `buy` or `sell` for `entry` and `update`; `long` and `short` are accepted |
| `entry` | number or string | Required for `entry` |
| `sl` | number or string | Optional |
| `tp`, `tps`, `tp1`, `tp2`, `tp3` | number, string or array | Up to three targets |
| `price` | number or string | Required for `close`, `sl_hit`, `tp_hit`; the exit price |
| `volume` | number or string | Printed as given |
| `pnl`, `rr` | number or string | Printed as given |
| `ticket` | number or string | Printed at the end |
| `label` | string | Up to 64 characters, printed at the end |
| `notes` | string | Up to 400 characters. Required for `notice` |

Numbers are printed exactly as you send them, so `1.08345` stays five decimals on a forex pair and `2345.12` stays two on gold.

## The optional forward webhook

Set `FORWARD_WEBHOOK_URL` (and `FORWARD_WEBHOOK_TOKEN` if the receiver wants a bearer token) and every accepted signal is also sent there as JSON: the normalized fields plus the finished `message` text. The Telegram post is not held up by it: a failing forward webhook is reported in the response as `"forwarded": false` with the reason, and the alert still reaches the channel.

That is the whole hook. Nothing is queued, nothing is retried beyond the Telegram 429 retry described below, and the relay never calls your webhook for an invalid signal.

## Limits and behaviour you should know

- **One 429 retry.** If Telegram answers 429 with `retry_after` up to 10 seconds, the relay waits and tries once more. Anything longer is reported to the caller as a 502 so you see it.
- **Telegram's own caps.** A bot message can be up to 4096 characters (the relay keeps its messages far below that) and Telegram allows roughly 20 messages per minute in a group.
- **Stateless by design.** There is no queue and no database. If the relay is down, the EA reports the failed WebRequest in the Experts tab and the alert is lost, which is the trade you make for not running a broker of your own.
- **No trade execution, no broker login, no member data.** The EA only reads its own account's deals. The relay sees symbol, prices, volume and your label.

## Charging for the channel

Broadcasting is the easy half. Selling access is the rest: invite links, renewals, removing lapsed members. [Memberwall](https://benthepythondev00.github.io/memberwall/) handles that side for Telegram channels and groups with Telegram Stars, and it is separate from this repository, which stays free and MIT licensed. Nothing in this code depends on it.

## FAQ

**Do I need a server to send MT5 signals to Telegram?**
Yes, unless you call the Bot API straight from MQL5. The EA posts to a relay because that keeps the bot token off trading machines and puts validation in one place. A 1 vCPU box or a container is enough.

**Can the EA post straight to Telegram without a relay?**
It can, with `WebRequest` pointed at `https://api.telegram.org/bot<TOKEN>/sendMessage` and a JSON body. The bot token then lives in the EA inputs on every machine, and nothing validates the message. This repository keeps the relay in front for that reason.

**Does this place trades or copy signals to members?**
No. It posts text and JSON. It never opens, modifies or closes a trade, holds no broker credentials, and does not touch member accounts.

**Why does WebRequest return -1 in my terminal?**
The URL is not in Tools, Options, Expert Advisors, "Allow WebRequest for listed URL". Add the exact relay URL, including the path. The EA prints this hint on error.

**Can I use it with a TradingView indicator instead of a strategy?**
Yes. Paste the JSON into the alert message. Any placeholder TradingView supports, such as `{{ticker}}`, `{{close}}` or `{{interval}}`, is substituted before the webhook is sent.

**Can I run it for several channels?**
Run one relay per channel, or run one relay and route on your side with the forward webhook. The relay has no routing table of its own.

## License

MIT, see `LICENSE`. Issues and pull requests are welcome. The relay tests run offline: `cd relay && npm test`.
