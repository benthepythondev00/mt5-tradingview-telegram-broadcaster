//+------------------------------------------------------------------+
//| TelegramSignalSender.mq5                                        |
//| Broadcast MT5 entry, stop-loss, take-profit and close events to  |
//| a Telegram signal channel through a self-hosted HTTP relay.      |
//| https://github.com/benthepythondev00/mt5-tradingview-telegram-broadcaster |
//+------------------------------------------------------------------+
#property copyright "benthepythondev"
#property link      "https://github.com/benthepythondev00/mt5-tradingview-telegram-broadcaster"
#property version   "1.00"
#property description "Sends entry and close events of this account to a relay that posts them in Telegram."

// The relay URL must be added under Tools > Options > Expert Advisors >
// "Allow WebRequest for listed URL", otherwise WebRequest returns -1.
input string InpRelayUrl        = "https://relay.example.com/signal"; // Relay endpoint
input string InpRelayToken      = "";                                 // Relay token (RELAY_TOKEN)
input bool   InpOnEntry         = true;                               // Broadcast new positions
input bool   InpOnClose         = true;                               // Broadcast closed positions
input string InpSymbols         = "";                                 // Only these symbols, "XAUUSD;EURUSD" (empty = all)
input long   InpMagic           = -1;                                 // Only this magic number (-1 = all)
input string InpLabel           = "";                                 // Channel label shown in the message
input int    InpTimeoutMs       = 5000;                               // WebRequest timeout in ms
input bool   InpSendTestOnStart = false;                              // Post a test notice when the EA starts
input bool   InpDryRun          = false;                              // Print the JSON instead of sending it

string g_symbols[];

//+------------------------------------------------------------------+
//| Escape a value for a JSON string                                 |
//+------------------------------------------------------------------+
string JsonEscape(const string value)
{
   string result = "";
   int length = StringLen(value);
   for(int i = 0; i < length; i++)
   {
      ushort code = StringGetCharacter(value, i);
      if(code == '"')
         result += "\\\"";
      else if(code == '\\')
         result += "\\\\";
      else if(code == '\n')
         result += "\\n";
      else if(code == '\r')
         result += "\\r";
      else if(code == '\t')
         result += "\\t";
      else if(code < 32)
         result += " ";
      else
         result += ShortToString(code);
   }
   return result;
}

//+------------------------------------------------------------------+
//| Format a price with the symbol's digits, empty when not set      |
//+------------------------------------------------------------------+
string PriceText(const string symbol, const double price)
{
   if(price <= 0.0)
      return "";
   int digits = (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS);
   return DoubleToString(price, digits);
}

//+------------------------------------------------------------------+
//| Whether the symbol passes the input filter                       |
//+------------------------------------------------------------------+
bool SymbolsAllowed(const string symbol)
{
   if(ArraySize(g_symbols) == 0)
      return true;
   for(int i = 0; i < ArraySize(g_symbols); i++)
      if(g_symbols[i] == symbol)
         return true;
   return false;
}

//+------------------------------------------------------------------+
//| POST one JSON payload to the relay                               |
//+------------------------------------------------------------------+
bool PostJson(const string json)
{
   if(InpDryRun)
   {
      Print("[dry-run] ", json);
      return true;
   }

   char data[];
   int length = StringToCharArray(json, data, 0, WHOLE_ARRAY, CP_UTF8) - 1;
   if(length <= 0)
   {
      Print("TelegramSignalSender: payload is empty");
      return false;
   }
   ArrayResize(data, length);

   char result[];
   string response_headers = "";
   string headers = "Content-Type: application/json\r\nX-Relay-Token: " + InpRelayToken + "\r\n";

   ResetLastError();
   int status = WebRequest("POST", InpRelayUrl, headers, InpTimeoutMs, data, result, response_headers);
   if(status == -1)
   {
      Print("TelegramSignalSender: WebRequest failed with error ", GetLastError(),
            ". Add ", InpRelayUrl, " to Tools > Options > Expert Advisors > Allow WebRequest for listed URL.");
      return false;
   }
   if(status != 200)
   {
      Print("TelegramSignalSender: relay returned HTTP ", status, " ", CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8));
      return false;
   }
   return true;
}

//+------------------------------------------------------------------+
//| Volume weighted entry price of a position taken from its deals   |
//+------------------------------------------------------------------+
double WeightedEntryPrice(const ulong position_id)
{
   if(!HistorySelectByPosition(position_id))
      return 0.0;
   double sum = 0.0;
   double volume = 0.0;
   int total = HistoryDealsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong ticket = HistoryDealGetTicket(i);
      if(ticket == 0)
         continue;
      if(HistoryDealGetInteger(ticket, DEAL_ENTRY) != DEAL_ENTRY_IN)
         continue;
      double deal_volume = HistoryDealGetDouble(ticket, DEAL_VOLUME);
      double deal_price = HistoryDealGetDouble(ticket, DEAL_PRICE);
      sum += deal_price * deal_volume;
      volume += deal_volume;
   }
   if(volume <= 0.0)
      return 0.0;
   return sum / volume;
}

//+------------------------------------------------------------------+
//| Broadcast an opened position                                     |
//+------------------------------------------------------------------+
void BroadcastEntry(const ulong position_id)
{
   if(!PositionSelectByTicket(position_id))
      return;
   string symbol = PositionGetString(POSITION_SYMBOL);
   if(!SymbolsAllowed(symbol))
      return;
   if(InpMagic >= 0 && PositionGetInteger(POSITION_MAGIC) != InpMagic)
      return;

   string side = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY) ? "buy" : "sell";
   string json = StringFormat("{\"type\":\"entry\",\"symbol\":\"%s\",\"side\":\"%s\",\"entry\":\"%s\",\"sl\":\"%s\",\"tp\":\"%s\",\"volume\":\"%s\",\"ticket\":\"%s\",\"label\":\"%s\"}",
                              JsonEscape(symbol),
                              side,
                              PriceText(symbol, PositionGetDouble(POSITION_PRICE_OPEN)),
                              PriceText(symbol, PositionGetDouble(POSITION_SL)),
                              PriceText(symbol, PositionGetDouble(POSITION_TP)),
                              DoubleToString(PositionGetDouble(POSITION_VOLUME), 2),
                              IntegerToString((long)position_id),
                              JsonEscape(InpLabel));
   PostJson(json);
}

//+------------------------------------------------------------------+
//| Broadcast a closed position                                      |
//+------------------------------------------------------------------+
void BroadcastClose(const ulong deal_ticket, const ulong position_id)
{
   if(!HistoryDealSelect(deal_ticket))
      return;
   string symbol = HistoryDealGetString(deal_ticket, DEAL_SYMBOL);
   if(!SymbolsAllowed(symbol))
      return;
   if(InpMagic >= 0 && HistoryDealGetInteger(deal_ticket, DEAL_MAGIC) != InpMagic)
      return;

   long deal_type = HistoryDealGetInteger(deal_ticket, DEAL_TYPE);
   string closed_side = (deal_type == DEAL_TYPE_BUY) ? "sell" : "buy";
   double profit = HistoryDealGetDouble(deal_ticket, DEAL_PROFIT)
                 + HistoryDealGetDouble(deal_ticket, DEAL_SWAP)
                 + HistoryDealGetDouble(deal_ticket, DEAL_COMMISSION);

   string json = StringFormat("{\"type\":\"close\",\"symbol\":\"%s\",\"side\":\"%s\",\"price\":\"%s\",\"entry\":\"%s\",\"volume\":\"%s\",\"pnl\":\"%s\",\"ticket\":\"%s\",\"label\":\"%s\"}",
                              JsonEscape(symbol),
                              closed_side,
                              PriceText(symbol, HistoryDealGetDouble(deal_ticket, DEAL_PRICE)),
                              PriceText(symbol, WeightedEntryPrice(position_id)),
                              DoubleToString(HistoryDealGetDouble(deal_ticket, DEAL_VOLUME), 2),
                              DoubleToString(profit, 2),
                              IntegerToString((long)position_id),
                              JsonEscape(InpLabel));
   PostJson(json);
}

//+------------------------------------------------------------------+
//| Start                                                            |
//+------------------------------------------------------------------+
int OnInit()
{
   if(StringFind(InpRelayUrl, "https://") != 0 && StringFind(InpRelayUrl, "http://") != 0)
   {
      Print("TelegramSignalSender: InpRelayUrl must start with https:// or http://");
      return INIT_PARAMETERS_INCORRECT;
   }
   if(!InpDryRun && StringLen(InpRelayToken) == 0)
   {
      Print("TelegramSignalSender: InpRelayToken is required, use RELAY_TOKEN from the relay");
      return INIT_PARAMETERS_INCORRECT;
   }

   ArrayResize(g_symbols, 0);
   if(StringLen(InpSymbols) > 0)
   {
      string parts[];
      int count = StringSplit(InpSymbols, ';', parts);
      for(int i = 0; i < count; i++)
      {
         string name = parts[i];
         StringTrimLeft(name);
         StringTrimRight(name);
         if(StringLen(name) == 0)
            continue;
         int size = ArraySize(g_symbols);
         ArrayResize(g_symbols, size + 1);
         g_symbols[size] = name;
      }
   }

   Print("TelegramSignalSender: ready, relay ", InpRelayUrl, ", symbols ",
         (ArraySize(g_symbols) == 0 ? "all" : InpSymbols),
         (InpDryRun ? ", dry run" : ""));

   if(InpSendTestOnStart)
   {
      string json = StringFormat("{\"type\":\"notice\",\"notes\":\"EA started on %s %s\",\"label\":\"%s\"}",
                                 JsonEscape(Symbol()),
                                 JsonEscape(EnumToString((ENUM_TIMEFRAMES)Period())),
                                 JsonEscape(InpLabel));
      PostJson(json);
   }
   return INIT_SUCCEEDED;
}

//+------------------------------------------------------------------+
//| Stop                                                             |
//+------------------------------------------------------------------+
void OnDeinit(const int reason)
{
   Print("TelegramSignalSender: stopped, reason ", reason);
}

//+------------------------------------------------------------------+
//| Trade transactions are the only event source this EA needs       |
//+------------------------------------------------------------------+
void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &request, const MqlTradeResult &result)
{
   if(trans.type != TRADE_TRANSACTION_DEAL_ADD)
      return;
   if(trans.deal == 0)
      return;
   if(!HistoryDealSelect(trans.deal))
      return;

   long entry_kind = HistoryDealGetInteger(trans.deal, DEAL_ENTRY);
   if(entry_kind == DEAL_ENTRY_IN && InpOnEntry)
      BroadcastEntry(trans.position);
   else if(entry_kind == DEAL_ENTRY_OUT && InpOnClose)
      BroadcastClose(trans.deal, trans.position);
}

//+------------------------------------------------------------------+
//| The EA reacts to trade transactions, not to ticks                |
//+------------------------------------------------------------------+
void OnTick()
{
}
