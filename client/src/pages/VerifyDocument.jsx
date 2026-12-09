import { Link, useParams } from "react-router-dom";
import { useAuth } from "../AuthContext";
import { VerificationLookup } from "./verificationShared";
import AuthShell, { AuthBrand } from "./AuthShell";

/**
 * Public page (no login needed): paste a verification code to confirm a
 * document is genuine and unaltered. A code can also be put in the URL,
 * e.g. /verify-document/KUET-7F3K-9QXD-M2RA, so it can be printed as a link or QR code.
 */
export default function VerifyDocument() {
  const { code } = useParams();
  const { user } = useAuth();

  return (
    <AuthShell>
      <div className="auth-page auth-card auth-page--mid">
        <AuthBrand />
        <h1>Verify a document</h1>
        <p className="auth-intro">
          Enter the code printed on, or sent with, an official KUET document. We'll confirm that the
          responsible authority verified it and that it hasn't been changed.
        </p>
        <VerificationLookup initialCode={code || ""} canCheckFile={Boolean(user)} />
        <div className="auth-foot">
          <Link to={user ? "/dashboard" : "/login"}>{user ? "Back to dashboard" : "Back to sign in"}</Link>
        </div>
      </div>
    </AuthShell>
  );
}
