"use client";

import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

// The browser side of login. Talks to /api/auth/* on the same origin; the session cookie is httpOnly, so no script reads it.
export const authClient = createAuthClient({ plugins: [twoFactorClient()] });
