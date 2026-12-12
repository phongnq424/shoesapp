import React, { useContext, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation, useRoute } from "@react-navigation/native";
import axios from "axios";
import Auth_Config from "../API/Auth_Config";
import { MyContext } from "../src/MyContext";
import { fonts, Text } from "../src/Typography";
import { AppScreen, formatPrice, PageHeading, palette, ProductPhoto, StateMessage } from "../src/CommerceUI";
import { orderStatus, paymentLabel } from "../src/OrderStatus";
import Payment from "../src/Payment";

export default function Order_Details() {
  const navigation = useNavigation();
  const { id, order: routeOrder } = useRoute().params || {};
  const { Localhost, Token, Orders } = useContext(MyContext);
  const order = routeOrder || Orders.find((candidate) => candidate.id === id);
  const [payment, setPayment] = useState(order?.payment ?? null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true); setError("");
    axios.get(`${Localhost}order_history_detail.php`, { ...Auth_Config(Token), params: { id_bill: id } })
      .then((response) => { if (active) setItems(Array.isArray(response.data) ? response.data : []); })
      .catch(() => { if (active) setError("Could not load this order."); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [Localhost, Token, id]);

  return <AppScreen>
    {loading ? <StateMessage loading title="Loading order" /> : error ?
      <StateMessage icon="cloud-offline-outline" title="Order unavailable" description={error} /> :
      <ScrollView contentContainerStyle={styles.content}>
        <Pressable accessibilityRole="button" onPress={() => navigation.goBack()} style={styles.back}>
          <Ionicons name="arrow-back" size={18} color={palette.mint} /><Text style={styles.backText}>Back to orders</Text></Pressable>
        <PageHeading eyebrow="ORDER DETAILS" title={`Order #${id}`} description={paymentLabel(payment) || orderStatus(order?.status)} />
        {order?.delivery ? <View style={styles.section}>
          <Text style={styles.sectionTitle}>DELIVER TO</Text>
          <Text style={styles.value}>{order.delivery.name}</Text>
          <Text style={styles.muted}>{order.delivery.phone}</Text>
          <Text style={styles.muted}>{order.delivery.address}</Text>
        </View> : null}
        <View style={styles.section}><Text style={styles.sectionTitle}>ITEMS</Text>
          {items.length ? items.map((item) => <View key={item.id} style={styles.line}>
            <ProductPhoto product={item} style={styles.photo} />
            <View style={styles.copy}><Text numberOfLines={2} style={styles.value}>{item.name || `Product #${item.id_product}`}</Text>
              <Text style={styles.muted}>Size {item.size} · Qty {item.quantity}</Text>
              <Text style={styles.price}>{formatPrice(Number(item.price) * Number(item.quantity))}</Text></View>
          </View>) : <Text style={styles.muted}>No products found for this order.</Text>}
        </View>
        {payment?.status === "pending" ? <View style={styles.payment}><Payment orderId={id} payment={payment}
          onChange={setPayment} onViewOrders={() => navigation.navigate("Order")} /></View> : null}
        <View style={styles.totalRow}><Text style={styles.value}>{paymentLabel(payment) || "Order total · Cash on delivery"}</Text>
          <Text style={styles.total}>{formatPrice(order?.total ?? items.reduce((sum, item) => sum + Number(item.price) * Number(item.quantity), 0))}</Text></View>
      </ScrollView>}
  </AppScreen>;
}

const styles = StyleSheet.create({
  content: { paddingBottom: 36 }, back: { alignItems: "center", flexDirection: "row", gap: 7, marginHorizontal: 22, minHeight: 44 },
  backText: { color: palette.mint, fontFamily: fonts.medium, fontSize: 13 },
  section: { borderTopColor: palette.border, borderTopWidth: 1, marginHorizontal: 22, paddingVertical: 20 },
  sectionTitle: { color: palette.mint, fontFamily: fonts.semiBold, fontSize: 11, letterSpacing: 1.1, marginBottom: 13 },
  value: { color: palette.text, fontFamily: fonts.medium, fontSize: 14 }, muted: { color: palette.muted, fontSize: 13, lineHeight: 21, marginTop: 3 },
  line: { flexDirection: "row", paddingVertical: 11 }, photo: { borderRadius: 11, height: 74, width: 74 }, copy: { flex: 1, marginLeft: 12 },
  price: { color: palette.mint, fontFamily: fonts.semiBold, fontSize: 13, marginTop: 4 },
  totalRow: { alignItems: "center", borderTopColor: palette.border, borderTopWidth: 1, flexDirection: "row", justifyContent: "space-between", marginHorizontal: 22, paddingTop: 20 },
  total: { color: palette.mint, fontFamily: fonts.bold, fontSize: 18 },
  payment: { marginTop: 8 },
});
