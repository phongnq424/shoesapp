import React, { useContext, useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import axios from "axios";
import Auth_Config from "../API/Auth_Config";
import { MyContext } from "./MyContext";
import { fonts, Text } from "./Typography";
import { ActionButton, palette } from "./CommerceUI";

export default function Payment({ orderId, payment, onViewOrders, onChange }) {
  const { Localhost, Token } = useContext(MyContext);
  const [current, setCurrent] = useState(payment);
  const [error, setError] = useState("");
  const [imageFailed, setImageFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const paid = current?.status === "paid";
  const imageUri = current?.qrImagePath
    ? `${String(Localhost).replace(/\/+$/, "")}${current.qrImagePath}`
    : `${String(Localhost).replace(/\/+$/, "")}/vietqr_demo.png?amount=${Math.round(Number(current?.amount) || 0)}&addInfo=${encodeURIComponent(current?.content || "")}`;

  const simulate = async () => {
    if (submitting || paid) return;
    try {
      setError("");
      setSubmitting(true);
      const response = await axios.post(`${Localhost}demo_payment.php`, { id_bill: orderId }, Auth_Config(Token));
      const next = response.data?.payment || { ...current, status: "paid" };
      setCurrent(next);
      onChange?.(next);
    } catch (requestError) {
      if (requestError.response?.status === 401) setError("Your session expired. Please sign in again.");
      else if (requestError.response?.status === 409) setError("This demo payment can no longer be completed.");
      else setError("Could not record the demo payment. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return <View style={styles.card}>
    {imageFailed ? <Text style={styles.fallback}>Không tải được mã VietQR. Kiểm tra kết nối rồi đặt lại đơn.</Text> :
      <Image accessibilityLabel={`VietQR ${current?.content || ""}, tài khoản giả ${current?.account || "0000000000"}`}
        onError={() => setImageFailed(true)} resizeMode="contain" source={{ uri: imageUri }} style={styles.qr} />}
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {paid ? <ActionButton title="View my orders" onPress={onViewOrders} style={styles.action} /> :
      <ActionButton title="Simulate payment" onPress={simulate} loading={submitting} style={styles.action} />}
  </View>;
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 22 },
  qr: { aspectRatio: 600 / 776, backgroundColor: "#FFFFFF", borderRadius: 12, width: "100%" },
  fallback: { color: palette.text, fontFamily: fonts.medium, fontSize: 14, lineHeight: 20 },
  note: { color: palette.muted, fontSize: 13, lineHeight: 19, marginTop: 14 },
  error: { color: "#FFB1B1", fontSize: 13, lineHeight: 18, marginTop: 12 },
  action: { marginTop: 16 },
});
