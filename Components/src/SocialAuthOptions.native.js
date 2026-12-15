import React, { useContext, useState } from "react";
import { ActivityIndicator, Alert, Platform, StyleSheet, TouchableOpacity, View } from "react-native";
import { FontAwesome5 } from "@expo/vector-icons";
import axios from "axios";
import Auth_Config from "../API/Auth_Config";
import { MyContext } from "./MyContext";
import { Text } from "./Typography";

const facebookAppId = process.env.EXPO_PUBLIC_FACEBOOK_APP_ID;
const googleWebClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;

const providers = [
  { provider: "google", name: "Google", icon: "google", configured: Boolean(googleWebClientId &&
    (Platform.OS !== "ios" || googleIosClientId)) },
  { provider: "facebook", name: "Facebook", icon: "facebook-f", configured: Boolean(facebookAppId &&
    process.env.EXPO_PUBLIC_FACEBOOK_CLIENT_TOKEN) },
];

async function getProviderToken(provider) {
  if (provider === "google") {
    const { GoogleOneTapSignIn, isSuccessResponse } = require("react-native-nitro-google-signin");
    GoogleOneTapSignIn.configure({
      webClientId: googleWebClientId,
      ...(Platform.OS === "ios" ? { iosClientId: googleIosClientId } : {}),
    });
    if (Platform.OS === "android") await GoogleOneTapSignIn.checkPlayServices();
    const result = await GoogleOneTapSignIn.presentExplicitSignIn();
    if (result.type === "cancelled") {
      if (Platform.OS === "ios") return null;
      throw new Error("Google did not complete sign-in. If you selected an account, check that the Web client ID and Android OAuth client are in the same Google Cloud project, and that this APK's SHA-1 is registered.");
    }
    if (!isSuccessResponse(result)) {
      throw new Error(`Google sign-in returned an unexpected result: ${result.type}`);
    }
    if (!result.data.idToken) throw new Error("Google did not return an identity token.");
    const photo = result.data.user?.photo;
    return {
      token: result.data.idToken,
      photo: typeof photo === "string" && photo.startsWith("https://") ? photo : null,
    };
  }
  const { AccessToken, AuthenticationToken, LoginManager, Profile } = require("react-native-fbsdk-next");
  const facebookPhoto = async () => {
    try {
      const profile = await Profile.getCurrentProfile();
      return typeof profile?.imageURL === "string" && profile.imageURL.startsWith("https://")
        ? profile.imageURL : null;
    } catch {
      return null;
    }
  };
  if (Platform.OS === "ios") {
    const { getRandomBytesAsync } = require("expo-crypto");
    const bytes = await getRandomBytesAsync(32);
    const nonce = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    const result = await LoginManager.logInWithPermissions(["public_profile", "email"], "limited", nonce);
    if (result.isCancelled) return null;
    const identity = await AuthenticationToken.getAuthenticationTokenIOS();
    if (!identity?.authenticationToken) throw new Error("Facebook did not return an identity token.");
    return { token: identity.authenticationToken, kind: "limited", nonce,
      photo: await facebookPhoto() };
  }
  const result = await LoginManager.logInWithPermissions(["public_profile", "email"]);
  if (result.isCancelled) return null;
  const access = await AccessToken.getCurrentAccessToken();
  if (!access?.accessToken) throw new Error("Facebook did not return an access token.");
  return { token: access.accessToken, kind: "access", photo: await facebookPhoto() };
}

export default function SocialAuthOptions({ mode = "login" }) {
  const auth = useContext(MyContext);
  const [pending, setPending] = useState(null);
  const [feedback, setFeedback] = useState("");

  const onPress = async ({ provider, configured }) => {
    if (!configured || pending) return;
    setPending(provider);
    setFeedback("");
    try {
      const credentials = await getProviderToken(provider);
      if (!credentials) return;
      const { photo, ...providerCredentials } = credentials;
      const linking = mode === "link";
      const response = await axios.post(
        `${auth.Localhost}${linking ? "social-link.php" : "social-login.php"}`,
        { provider, ...providerCredentials },
        linking ? Auth_Config(auth.Token) : undefined
      );
      if (linking) {
        Alert.alert("Account linked", `You can now sign in with ${provider}.`);
      } else if (response.data?.token && response.data?.user?.id) {
        auth.Signin({ ...response.data, socialPhoto: response.data.socialPhoto || photo });
      } else {
        throw new Error("The server returned an invalid account response.");
      }
    } catch (error) {
      if ((provider === "facebook" || Platform.OS === "ios") &&
        (error?.code === "12501" || error?.code === "SIGN_IN_CANCELLED")) return;
      const code = error.response?.data?.code;
      const message = code === "ACCOUNT_LINK_REQUIRED"
        ? "Sign in to your existing account, then link this provider in your profile."
        : Platform.OS === "android" && error?.code === "DEVELOPER_ERROR"
          ? "Google rejected this app's OAuth configuration. Check the Android package name, this APK's SHA-1, and that the Web and Android clients belong to the same Google Cloud project."
        : provider === "google" && Platform.OS === "android" &&
          (error?.code === "SIGN_IN_CANCELLED" || error?.code === "12501")
          ? "Google did not finish sign-in. If you selected an account, verify the installed APK's SHA-1 and that the Android and Web OAuth clients are in the same Google Cloud project."
        : code === "SOCIAL_EMAIL_REQUIRED"
          ? "Facebook did not share your email. Allow email access in Facebook and try again."
          : code === "SOCIAL_LOGIN_NOT_CONFIGURED"
            ? "This sign-in method has not been configured on the server yet."
            : error.response?.data?.message || error.message || "Please try again.";
      setFeedback(message);
      Alert.alert("Sign-in error", message);
    } finally {
      setPending(null);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.separator}>
        <View style={styles.line} />
        <Text style={styles.separatorText}>{mode === "link" ? "Link another sign-in method" : "Or continue with"}</Text>
        <View style={styles.line} />
      </View>
      <View style={styles.buttons}>
        {providers.map((item) => (
          <TouchableOpacity
            accessibilityLabel={`${mode === "link" ? "Link" : "Sign in with"} ${item.name}`}
            accessibilityRole="button"
            accessibilityState={{ disabled: !item.configured || Boolean(pending), busy: pending === item.provider }}
            disabled={!item.configured || Boolean(pending)}
            key={item.provider}
            onPress={() => onPress(item)}
            style={[styles.button, (!item.configured || pending) && styles.disabled]}
          >
            {pending === item.provider ? <ActivityIndicator color="#9FF8EF" /> : <FontAwesome5 name={item.icon} size={17} color="#9FF8EF" />}
            <Text style={styles.buttonText}>{item.name}</Text>
          </TouchableOpacity>
        ))}
      </View>
      {Boolean(feedback) && <Text style={styles.error}>{feedback}</Text>}
      {!providers.some((item) => item.configured) &&
        <Text style={styles.hint}>Set provider IDs and rebuild the development app to enable sign-in.</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { marginTop: 24 },
  separator: { alignItems: "center", flexDirection: "row" },
  line: { backgroundColor: "#46505E", flex: 1, height: 1 },
  separatorText: { color: "#9EA8B6", fontSize: 11, marginHorizontal: 12 },
  buttons: { flexDirection: "row", gap: 10, marginTop: 16 },
  button: { alignItems: "center", backgroundColor: "#303744", borderColor: "#46505E", borderRadius: 14,
    borderWidth: 1, flex: 1, flexDirection: "row", height: 48, justifyContent: "center", gap: 9 },
  buttonText: { color: "#FFFFFF", fontSize: 13 },
  disabled: { opacity: 0.45 },
  hint: { color: "#9EA8B6", fontSize: 10, marginTop: 10, textAlign: "center" },
  error: { color: "#FFB4AB", fontSize: 12, marginTop: 10, textAlign: "center" },
});
