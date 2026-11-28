# TreKord prototype

TreKord is a Nigerian SME bookkeeping prototype with a desktop workspace and a mobile-first chat entry point.

## Try it

Start Apache in XAMPP and open `http://localhost/web/trekord-bot/`.

- **Create account** saves a local account and starts with an empty workspace. Income, expenses, invoices and customers are saved in this browser on this device.
- **Sign in** works for accounts previously created in that same browser and device.
- **Explore the demo workspace** loads fictional sample records without changing your local account.
- Upload an `.xlsx` workbook or `.csv` from the chat attachment button or the Transactions page. TreKord previews detected columns, lets you adjust the mapping, and skips rows missing a description, valid amount, or income/expense direction. The first worksheet is used for `.xlsx`; convert legacy `.xls` files to `.xlsx` or `.csv` first.
- On mobile, the assistant opens first. Users can describe a sale or expense in chat, ask for a summary, or switch to Home and Records from the bottom navigation.

Local accounts and records do not sync across devices or browsers and cannot be recovered if this device's browser storage is cleared. Passwords are stored as salted PBKDF2 verifiers in local browser storage; this is suitable for a local prototype, not production authentication. PocketBase remains disconnected. Invoice, payment, banking, and tax filing integrations are not connected.
