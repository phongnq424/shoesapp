import React, { useContext, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import axios from "axios";
import Auth_Config from "../API/Auth_Config";
import { MyContext } from "./MyContext";
import { fonts, Text, TextInput } from "./Typography";
import { ActionButton, AppScreen, formatPrice, PageHeading, palette, ProductPhoto, StateMessage } from "./CommerceUI";
import Payment from "./Payment";

export default function CheckoutFlow({ items, fromBag = false }) {
  const navigation = useNavigation();
  const auth = useContext(MyContext);
  const { User, Localhost, Token, HomeData } = auth;
  const [name, setName] = useState(String(User.name ?? ""));
  const [phone, setPhone] = useState(String(User.phone ?? ""));
  const [address, setAddress] = useState(String(User.address ?? ""));
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({});
  const [placed, setPlaced] = useState(false);
  const [demoPayment, setDemoPayment] = useState(null);
  const [orderId, setOrderId] = useState(null);
  const [method, setMethod] = useState("vietqr");
  const lines = items.map((item) => ({
    ...item,
    product: HomeData.find((candidate) => candidate.id === item.id) || item.product || null,
  }));
  const total = lines.reduce((sum, line) => sum + Number(line.product?.price || 0) * Number(line.quantity || 0), 0);

  const placeOrder = async () => {
    if (submittingRef.current || placed) return;
    const delivery = { name: name.trim(), phone: phone.trim(), address: address.trim() };
    const nextErrors = {};
    if (delivery.name.length < 2 || delivery.name.length > 100) nextErrors.name = "Enter a name between 2 and 100 characters.";
    if (delivery.phone.length < 6 || delivery.phone.length > 20) nextErrors.phone = "Enter a phone number between 6 and 20 characters.";
    if (delivery.address.length < 5 || delivery.address.length > 255) nextErrors.address = "Enter an address between 5 and 255 characters.";
    setFieldErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    try {
      setError("");
      submittingRef.current = true;
      setSubmitting(true);
      const response = await axios.post(`${Localhost}cart.php`, {
        arrayDetail: items.map(({ id, size, quantity }) => ({ id, size, quantity })),
        delivery, fromBag, method
      }, Auth_Config(Token));
      setOrderId(response.data?.orderId ?? null);
      setDemoPayment(response.data?.payment?.provider === "vietqr-demo" ? response.data.payment : null);
      setPlaced(true);
      if (fromBag) {
        auth.setBagData([]);
        auth.setTotalPrice(0);
      }
    } catch (requestError) {
      if (requestError.response?.status === 400) setError("Please check the delivery details and quantities.");
      else if (requestError.response?.status === 401) setError("Your session expired. Please sign in again.");
      else if (requestError.response?.data?.code === "OUT_OF_STOCK") {
        setError(`${requestError.response.data.message}. Go back and choose another size or quantity.`);
      } else if (requestError.response?.data?.code === "PRODUCT_ARCHIVED") {
        setError("A shoe in this order is no longer available. Go back and update your bag.");
      }
      else setError("Could not place the order. Check your connection and try again.");
    } finally { submittingRef.current = false; setSubmitting(false); }
  };

  const viewOrders = () => navigation.navigate("MyOrder", { screen: "Order" });
  if (placed && demoPayment) return <AppScreen><ScrollView contentContainerStyle={styles.content}>
    <Payment orderId={orderId} payment={demoPayment} onViewOrders={viewOrders} />
  </ScrollView></AppScreen>;
  if (placed) return <AppScreen><StateMessage icon="checkmark-circle-outline" title="Order placed"
    description="Pay when your order arrives."
    action="View my orders" onAction={viewOrders} /></AppScreen>;

  return <AppScreen>
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.flex}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable accessibilityRole="button" accessibilityLabel={fromBag ? "Back to bag" : "Back to product"}
          onPress={() => navigation.goBack()} style={styles.back}>
          <Ionicons name="arrow-back" size={18} color={palette.mint} />
          <Text style={styles.backText}>{fromBag ? "Back to bag" : "Back to product"}</Text>
        </Pressable>
        <PageHeading eyebrow="SECURE CHECKOUT" title="Check out" description="Confirm your delivery details and choose how to pay." />
        {items.length === 0 ? <StateMessage title="Your bag is empty" description="Add a product before checking out." /> : <>
          <Text style={styles.section}>DELIVERY DETAILS</Text>
          <View style={styles.field}><Text style={styles.label}>Recipient name</Text>
            <TextInput accessibilityLabel="Recipient name" autoCapitalize="words" onChangeText={(value) => {
              setName(value); setFieldErrors((current) => ({ ...current, name: "" }));
            }} placeholder="Full name" placeholderTextColor={palette.muted}
              style={[styles.input, fieldErrors.name && styles.inputError]} value={name} />
            {fieldErrors.name ? <Text accessibilityRole="alert" style={styles.fieldError}>{fieldErrors.name}</Text> : null}</View>
          <View style={styles.field}><Text style={styles.label}>Phone number</Text>
            <TextInput accessibilityLabel="Phone number" keyboardType="phone-pad" onChangeText={(value) => {
              setPhone(value); setFieldErrors((current) => ({ ...current, phone: "" }));
            }} placeholder="Phone number" placeholderTextColor={palette.muted}
              style={[styles.input, fieldErrors.phone && styles.inputError]} value={phone} />
            {fieldErrors.phone ? <Text accessibilityRole="alert" style={styles.fieldError}>{fieldErrors.phone}</Text> : null}</View>
          <View style={styles.field}><Text style={styles.label}>Delivery address</Text>
            <TextInput accessibilityLabel="Delivery address" multiline onChangeText={(value) => {
              setAddress(value); setFieldErrors((current) => ({ ...current, address: "" }));
            }}
              placeholder="Street, district, city" placeholderTextColor={palette.muted}
              style={[styles.input, styles.address, fieldErrors.address && styles.inputError]} value={address} />
            {fieldErrors.address ? <Text accessibilityRole="alert" style={styles.fieldError}>{fieldErrors.address}</Text> : null}</View>
          <Text style={[styles.hint, styles.profileHint]}>These details are saved with this order. Your profile stays as it is.</Text>
          <Text style={styles.section}>YOUR ORDER</Text>
          {lines.map((line, index) => <View key={`${line.id}-${line.size}-${index}`} style={styles.line}>
            <ProductPhoto product={line.product} style={styles.thumbnail} />
            <View style={styles.lineCopy}>
              <Text numberOfLines={2} style={styles.productName}>{line.product?.name || line.product?.nameProduct || `Product #${line.id}`}</Text>
              <Text style={styles.detail}>Size {line.size} · Qty {line.quantity}</Text>
              {line.product ? <Text style={styles.price}>{formatPrice(Number(line.product.price) * Number(line.quantity))}</Text> : null}
            </View></View>)}
          <View style={styles.totalRow}><Text style={styles.totalLabel}>Estimated total</Text><Text style={styles.total}>{formatPrice(total)}</Text></View>
          <View style={styles.methods}>
            <Pressable accessibilityRole="radio" accessibilityLabel="QR payment" accessibilityState={{ selected: method === "vietqr" }}
              onPress={() => setMethod("vietqr")} style={[styles.payment, method === "vietqr" && styles.paymentSelected]}>
              <Ionicons name="qr-code-outline" size={22} color={palette.mint} />
              <View style={styles.paymentCopy}><Text style={styles.paymentTitle}>QR payment</Text>
                <Text style={styles.hint}>Pay with a VietQR code for this total.</Text></View>
              <Ionicons name={method === "vietqr" ? "checkmark-circle" : "ellipse-outline"} size={22} color={method === "vietqr" ? palette.mint : palette.muted} />
            </Pressable>
            <Pressable accessibilityRole="radio" accessibilityLabel="Cash on delivery" accessibilityState={{ selected: method === "cod" }}
              onPress={() => setMethod("cod")} style={[styles.payment, method === "cod" && styles.paymentSelected]}>
              <Ionicons name="cash-outline" size={22} color={palette.mint} />
              <View style={styles.paymentCopy}><Text style={styles.paymentTitle}>Cash on delivery</Text>
                <Text style={styles.hint}>Pay when your order arrives.</Text></View>
              <Ionicons name={method === "cod" ? "checkmark-circle" : "ellipse-outline"} size={22} color={method === "cod" ? palette.mint : palette.muted} />
            </Pressable>
          </View>
          {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          <ActionButton title="Place order" onPress={placeOrder} loading={submitting} style={styles.submit} />
        </>}
      </ScrollView>
    </KeyboardAvoidingView>
  </AppScreen>;
}

const styles = StyleSheet.create({
  flex: { flex: 1 }, content: { paddingBottom: 36 },
  back: { alignItems: "center", alignSelf: "flex-start", flexDirection: "row", gap: 7,
    marginHorizontal: 22, minHeight: 44 },
  backText: { color: palette.mint, fontFamily: fonts.medium, fontSize: 13 },
  section: { color: palette.mint, fontFamily: fonts.semiBold, fontSize: 12, letterSpacing: 1.1, marginBottom: 12, marginHorizontal: 22, marginTop: 10 },
  field: { marginBottom: 14, marginHorizontal: 22 },
  label: { color: palette.text, fontFamily: fonts.medium, fontSize: 13, marginBottom: 7 },
  input: { backgroundColor: palette.surface, borderColor: palette.border, borderRadius: 12, borderWidth: 1, color: palette.text, fontSize: 15, minHeight: 50, paddingHorizontal: 15, paddingVertical: 10 },
  inputError: { borderColor: palette.danger },
  fieldError: { color: "#FFB1B1", fontSize: 12, marginTop: 6 },
  address: { minHeight: 88, textAlignVertical: "top" },
  hint: { color: palette.muted, fontSize: 12, lineHeight: 18, marginTop: 3 },
  profileHint: { marginBottom: 16, marginHorizontal: 22 },
  line: { borderBottomColor: palette.border, borderBottomWidth: 1, flexDirection: "row", marginHorizontal: 22, paddingVertical: 12 },
  thumbnail: { borderRadius: 10, height: 68, width: 68 },
  lineCopy: { flex: 1, marginLeft: 13 },
  productName: { color: palette.text, fontFamily: fonts.medium, fontSize: 14 },
  detail: { color: palette.muted, fontSize: 12, marginTop: 4 },
  price: { color: palette.mint, fontFamily: fonts.semiBold, fontSize: 13, marginTop: 4 },
  totalRow: { alignItems: "center", flexDirection: "row", justifyContent: "space-between", marginHorizontal: 22, paddingVertical: 16 },
  totalLabel: { color: palette.muted, fontSize: 14 },
  total: { color: palette.mint, fontFamily: fonts.bold, fontSize: 20 },
  methods: { gap: 10, marginHorizontal: 22 },
  payment: { alignItems: "center", backgroundColor: palette.surface, borderColor: "transparent", borderRadius: 14, borderWidth: 1, flexDirection: "row", padding: 15 },
  paymentSelected: { borderColor: palette.mint },
  paymentCopy: { flex: 1, marginLeft: 12 },
  paymentTitle: { color: palette.text, fontFamily: fonts.medium, fontSize: 14 },
  error: { color: "#FFB1B1", fontSize: 13, lineHeight: 18, marginHorizontal: 22, marginTop: 16 },
  submit: { marginHorizontal: 22, marginTop: 20 },
});
