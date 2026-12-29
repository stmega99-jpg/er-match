// Server-only. Calls the backend as service_role (SigV4, no key), which bypasses RLS.
// Never import this from a client component.
import { createClient } from "@aws-amplifygen3/backend-client-js";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

let admin: ReturnType<typeof createClient> | undefined;

export function backend() {
  if (!admin) {
    const url = process.env.AMPLIFY_BACKEND_URL;
    if (!url) throw new Error("AMPLIFY_BACKEND_URL is not set");
    admin = createClient(url, { awsCredentialsProvider: fromNodeProviderChain() });
  }
  return admin;
}
