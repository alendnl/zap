# Setting up mail for password reset

Password reset sends a 6-digit code by email from `zap-api`. It starts turned **off** (`MAIL_MODE=off`), so nothing breaks while you set up a mailbox.

> Never paste the mailbox password into a chat, a file, a Git commit, or a GitHub issue. The commands below ask for it silently so it stays out of your terminal history too.

## 1. Make or choose the mailbox (Gmail example)

1. Open Google Account settings for the mailbox that will send ZAP emails (for example, a dedicated Gmail account for ZAP).
2. Turn on **2-Step Verification** (**Security → 2-Step Verification**).
3. Create an **App password** (**Security → App passwords**), name it `ZAP API`, and keep the 16-character password open on your screen until step 2 finishes.

A regular Gmail account allows about **500 emails per day**. ZAP stops sending at **400 per day** on each API machine to stay safely below that limit.

## 2. Save the password in Google Cloud Secret Manager

Run this command in your terminal. It waits silently for you to paste the app password (nothing is shown on screen), then saves it as the secret `zap-mail-password`:

```bash
read -rs P && printf %s "$P" | gcloud secrets create zap-mail-password \
  --project=zap-platform-prod \
  --replication-policy=automatic \
  --data-file=- ; unset P
```

Allow `zap-api` to read this secret:

```bash
gcloud secrets add-iam-policy-binding zap-mail-password \
  --project=zap-platform-prod \
  --member="serviceAccount:zap-api-runtime@zap-platform-prod.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"
```

## 3. Connect the secret and turn mail on

Replace nothing in the command with your password — it asks for your sender email address cleanly without putting it in shell history:

```bash
read -rp "Sender email address: " MAIL_ADDR
gcloud run services update zap-api \
  --project=zap-platform-prod \
  --region=asia-south1 \
  --update-secrets="MAIL_PASSWORD=zap-mail-password:latest" \
  --update-env-vars="MAIL_MODE=smtp,MAIL_HOST=smtp.gmail.com,MAIL_PORT=587,MAIL_FROM_NAME=ZAP,MAIL_ADDRESS=${MAIL_ADDR}"
unset MAIL_ADDR
```

Future deploys in `.github/workflows/ci.yml` use `--update-secrets` and `--update-env-vars`, so they keep these mail settings and do not fail when the secret does not exist yet.

Before enabling `MAIL_MODE=smtp`, make sure the `password_resets` TTL index exists on both databases (`db.password_resets.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })`). Deploys do not run `ensure_indexes`.

## 4. Test it with your own account

1. Open `https://codezap.in/forgot-password`.
2. Enter your own account's email address and press **Send code**.
3. Check both your **inbox** and your **spam folder**.
4. Enter the 6-digit code, set a new password, and confirm you can sign in on `/login`.
5. Confirm any older logged-in tab asks you to sign in again.

## 5. Turn it off again

If anything goes wrong or you want to pause password reset emails immediately:

```bash
gcloud run services update zap-api \
  --project=zap-platform-prod \
  --region=asia-south1 \
  --update-env-vars="MAIL_MODE=off"
```

With `MAIL_MODE=off`, `/forgot-password` shows: *"Password reset is not available right now. Please ask your teacher."*

## 6. Rotating the password later

```bash
read -rs P && printf %s "$P" | gcloud secrets versions add zap-mail-password \
  --project=zap-platform-prod \
  --data-file=- ; unset P

gcloud run services update zap-api \
  --project=zap-platform-prod \
  --region=asia-south1 \
  --update-secrets="MAIL_PASSWORD=zap-mail-password:latest"
```

## 7. Using another mail provider (Brevo, Zoho, Resend, Mailgun, etc.)

All outgoing mail goes through `ZAP-BE/app/mail.py`. No code change is needed for another SMTP provider — only update the environment variables and secret:

- `MAIL_HOST` — your provider's SMTP hostname (STARTTLS)
- `MAIL_PORT` — usually `587`
- `MAIL_ADDRESS` — the SMTP login / verified sender address
- `MAIL_FROM_NAME` — display name (for example `ZAP`)
- `MAIL_PASSWORD` — stored in `zap-mail-password` in Secret Manager
