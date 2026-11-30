# Approval-only model registration

## Entry paths

- Client: the public /join/ form creates a private CLIENT account.
- Model: the public model choice opens https://t.me/kissedbyevie so the applicant DMs the owner first. It does not show a public model registration form.
- Just browsing..: anonymous guest; no account required.

## Owner approval and sending the link

1. Review the applicant in the existing Telegram conversation.
2. Sign in as an existing trusted admin at /model-invite-admin/.
3. Tap Approve & create private link, optionally noting the Telegram username.
4. Tap Send in Telegram (opens the Telegram chat picker) or copy the invitation into the applicant's personal chat.
5. The invitee opens the private /model-invite/ link and creates an account or signs in.
6. The invitation is redeemed only after Supabase authenticates the invitee. The account becomes a private MODEL profile.
7. Model profile customization is available at /profile/. Public publishing, age verification and selling permissions remain separate.

Tokens are 256-bit random values, hashed with SHA-256 before database storage, valid for seven days and redeemable once. The token appears only in a fragment of the private invite URL, never in the HTTP path or query string. Avoid forwarding the link to anyone other than the approved applicant.

## Automatic Telegram messaging limitation

The owner-controlled API can attempt bot-based automatic sending if NS_TELEGRAM_BOT_TOKEN is privately configured and the applicant has already initiated a conversation with the bot, yielding their verified Telegram chat ID. Telegram bots cannot initiate conversations with someone who has not started the bot. A DM received by a personal Telegram account at @kissedbyevie does NOT automatically reach the bot. Sending inside the same personal chat would require an explicitly authorized personal-account Telegram integration, not currently connected. Until then, the Send in Telegram control lets the owner choose the recipient and send the unique link.

## Live backend

- Deployed Edge Function: ns-model-invite, JWT required, issue owner-only and redeem authenticated.
- Applied migrations: 20261130143240 profile customization, 20261130143817 private model invites, 20261130143914 Telegram invite metadata, 20261130143946 invite-only model RLS.
- Client cannot self-upgrade to MODEL by modifying frontend state or user_metadata. PostgreSQL RLS rejects unapproved transitions.
- Invite redemption and role-isolation security tests passed in rollback-only transactions.

## Review before public launch

New join, model-invite, model-invite-admin and profile screens are in draft PR #22, not merged or deployed to the static production site. Confirm Auth email confirmation redirects, login persistence, image uploads, CORS and mobile browser behavior. Ko-fi payment automation is deferred.
