import { GoogleLogin as GoogleButton, GoogleOAuthProvider } from "@react-oauth/google";
import { GOOGLE_CLIENT_ID } from "../googleConfig";

// The provider loads Google's script, so only pages that show the button download it.
export default function GoogleLogin(props) {
  return (
    <GoogleOAuthProvider clientId={GOOGLE_CLIENT_ID}>
      <GoogleButton {...props} />
    </GoogleOAuthProvider>
  );
}
