#!/usr/bin/env python3
"""Enrol an authenticator app (TOTP) on an EventWyse staff account.

Staff permissions need a second factor, and there is no admin frontend yet,
so this script does the enrolment against the Supabase Auth API:

  1. signs in with email + password (the password is never shown or stored),
  2. removes any unfinished enrolment from an earlier attempt,
  3. creates a TOTP factor and opens its QR code in your browser
     (the setup key is printed too, for typing in by hand),
  4. asks for the 6-digit code from the app and verifies it.

Usage:
  python3 scripts/enrol_mfa.py                      # EventWyse (key fetched with the Supabase CLI)
  python3 scripts/enrol_mfa.py --url URL --key KEY  # any project (KEY = publishable/anon key)

Run it in your own terminal: it prompts for input.
"""
import argparse
import base64
import getpass
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser

EVENTWYSE_REF = "vsnrvvjyapbkkojcxdam"


def fail(msg):
    print(f"\n✗ {msg}")
    sys.exit(1)


def publishable_key(ref):
    """Fetch the project's publishable key with the logged-in Supabase CLI."""
    try:
        out = subprocess.run(
            ["supabase", "projects", "api-keys", "--project-ref", ref, "-o", "json"],
            capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError):
        fail("Could not fetch the project key. Run `supabase login`, or pass --url and --key.")
    data = json.loads(out)
    keys = data if isinstance(data, list) else data.get("keys", data.get("api_keys", []))
    for wanted in ("publishable", None):
        for k in keys:
            if (wanted and k.get("type") == wanted) or (not wanted and k.get("name") == "anon"):
                return k["api_key"]
    fail("No publishable key found for the project.")


def api(base, key, method, path, body=None, token=None):
    headers = {"apikey": key, "Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, {"msg": raw.decode(errors="replace")}
    except urllib.error.URLError as e:
        fail(f"Could not reach {base}: {e.reason}")


def message(resp):
    return resp.get("msg") or resp.get("error_description") or resp.get("message") or json.dumps(resp)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", help="Project URL, e.g. https://<ref>.supabase.co")
    ap.add_argument("--key", help="Publishable (anon) key")
    ap.add_argument("--email", help="Account email (asked for if omitted)")
    args = ap.parse_args()

    base = (args.url or f"https://{EVENTWYSE_REF}.supabase.co").rstrip("/")
    key = args.key or publishable_key(EVENTWYSE_REF)
    print(f"Project: {base}\n")

    # 1. Sign in
    email = args.email or input("Email: ").strip()
    password = getpass.getpass("Password (hidden): ")
    s, session = api(base, key, "POST", "/auth/v1/token?grant_type=password",
                     {"email": email, "password": password})
    del password
    if s != 200:
        fail(f"Sign-in failed: {message(session)}")
    token = session["access_token"]

    # 2. Existing factors
    s, user = api(base, key, "GET", "/auth/v1/user", token=token)
    factors = user.get("factors") or []
    verified = [f for f in factors if f.get("status") == "verified" and f.get("factor_type") == "totp"]
    for f in factors:
        if f.get("status") != "verified":
            api(base, key, "DELETE", f"/auth/v1/factors/{f['id']}", token=token)
    if verified:
        names = ", ".join(f.get("friendly_name") or f["id"][:8] for f in verified)
        print(f"This account already has a verified authenticator: {names}.")
        if input("Add another one (e.g. a backup phone)? [y/N] ").strip().lower() != "y":
            print("Nothing changed.")
            return
        # Adding a factor when one exists needs an aal2 session.
        code = input("Code from your EXISTING authenticator app: ").strip()
        fid = verified[0]["id"]
        s, ch = api(base, key, "POST", f"/auth/v1/factors/{fid}/challenge", {}, token)
        s, sess = api(base, key, "POST", f"/auth/v1/factors/{fid}/verify",
                      {"challenge_id": ch.get("id"), "code": code}, token)
        if s != 200:
            fail(f"That code was not accepted: {message(sess)}")
        token = sess["access_token"]

    # 3. Enrol
    friendly = input("Name for this authenticator [EventWyse " + time.strftime("%Y-%m-%d") + "]: ").strip() \
        or "EventWyse " + time.strftime("%Y-%m-%d %H:%M")
    s, factor = api(base, key, "POST", "/auth/v1/factors",
                    {"factor_type": "totp", "friendly_name": friendly, "issuer": "EventWyse"}, token)
    if s != 200:
        fail(f"Could not start enrolment: {message(factor)}\n"
             "  (If it says MFA is disabled, run `supabase config push` first.)")
    totp = factor["totp"]

    qr_path = None
    qr = totp.get("qr_code", "")
    if qr.startswith("data:image/svg+xml"):
        header, _, payload = qr.partition(",")
        svg = base64.b64decode(payload) if ";base64" in header else urllib.parse.unquote(payload).encode()
        fd, qr_path = tempfile.mkstemp(prefix="eventwyse-mfa-", suffix=".svg")
        with os.fdopen(fd, "wb") as fh:
            fh.write(svg)
        os.chmod(qr_path, 0o600)
        webbrowser.open("file://" + qr_path)
        print("\nThe QR code has opened in your browser. Scan it with your authenticator app")
        print("(Google Authenticator, Microsoft Authenticator, 1Password, Aegis, ...).")
    print(f"\nCan't scan? Add it by hand with this setup key:\n\n    {totp['secret']}\n")

    # 4. Verify
    try:
        for attempt in range(3):
            code = input("6-digit code from the app: ").strip().replace(" ", "")
            s, ch = api(base, key, "POST", f"/auth/v1/factors/{factor['id']}/challenge", {}, token)
            if s != 200:
                fail(f"Could not create a challenge: {message(ch)}")
            s, verify = api(base, key, "POST", f"/auth/v1/factors/{factor['id']}/verify",
                            {"challenge_id": ch["id"], "code": code}, token)
            if s == 200:
                print(f"\n✓ Authenticator \"{friendly}\" enrolled. Staff actions now work after you enter a code.")
                print("  Tip: enrol a second device as a backup; Supabase has no backup codes.")
                return
            print(f"  Not accepted ({message(verify)}). Check the phone's clock and try the next code.")
        api(base, key, "DELETE", f"/auth/v1/factors/{factor['id']}", token=token)
        fail("Three wrong codes. The unfinished enrolment was removed; run the script again.")
    finally:
        if qr_path and os.path.exists(qr_path):
            os.remove(qr_path)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nCancelled.")
