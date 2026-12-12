import React, { useCallback, useContext, useState } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import Get_Orders from "../API/Get_Orders";
import { MyContext } from "../src/MyContext";
import { fonts, Text } from "../src/Typography";
import { AppScreen, formatPrice, PageHeading, palette, StateMessage } from "../src/CommerceUI";
import { orderStatus, paymentLabel } from "../src/OrderStatus";

export default function Order() {
  const navigation = useNavigation();
  const { Orders, Localhost, Token, setOrders } = useContext(MyContext);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    setLoading(true); setError("");
    try { await Get_Orders({ Localhost, Token, setOrders }); }
    catch { setError("Could not load your orders. Check your connection."); }
    finally { setLoading(false); }
  }, [Localhost, Token, setOrders]);
  useFocusEffect(useCallback(() => { refresh(); }, [refresh]));

  return <AppScreen>
    {loading && !Orders.length ? <StateMessage loading title="Loading orders" /> : error && !Orders.length ?
      <StateMessage icon="cloud-offline-outline" title="Orders unavailable" description={error} action="Try again" onAction={refresh} /> :
      !Orders.length ? <StateMessage icon="receipt-outline" title="No orders yet" description="Your orders will appear here after checkout."
        action="Explore shoes" onAction={() => navigation.navigate("Main", { screen: "Home" })} /> :
      <FlatList data={Orders} keyExtractor={(item) => String(item.id)} contentContainerStyle={styles.list}
        refreshing={loading} onRefresh={refresh}
        ListHeaderComponent={<><PageHeading eyebrow="YOUR PURCHASES" title="My orders" description="Follow each order from checkout to delivery." />
          {error ? <Text style={styles.error}>{error}</Text> : null}</>}
        renderItem={({ item }) => <Pressable accessibilityRole="button"
          accessibilityLabel={`Order ${item.id}, ${paymentLabel(item.payment) || orderStatus(item.status)}, ${formatPrice(item.total)}`}
          onPress={() => navigation.navigate("Order Detail", { id: item.id, order: item })}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}>
          <View style={styles.icon}><Ionicons name="cube-outline" size={24} color={palette.mint} /></View>
          <View style={styles.copy}><Text style={styles.number}>Order #{item.id}</Text>
            <Text style={styles.date}>{String(item.date_order || "").slice(0, 10)}</Text>
            <Text style={styles.status}>{paymentLabel(item.payment) || orderStatus(item.status)}</Text></View>
          <View style={styles.right}><Text style={styles.total}>{formatPrice(item.total)}</Text>
            <Ionicons name="chevron-forward" size={18} color={palette.muted} /></View>
        </Pressable>} />}
  </AppScreen>;
}

const styles = StyleSheet.create({
  list: { paddingBottom: 32 }, row: { alignItems: "center", borderBottomColor: palette.border, borderBottomWidth: 1, flexDirection: "row", marginHorizontal: 22, minHeight: 104, paddingVertical: 14 },
  icon: { alignItems: "center", backgroundColor: palette.surface, borderRadius: 13, height: 56, justifyContent: "center", width: 56 },
  copy: { flex: 1, marginLeft: 13 }, number: { color: palette.text, fontFamily: fonts.semiBold, fontSize: 15 },
  date: { color: palette.muted, fontSize: 12, marginTop: 4 }, status: { color: palette.mint, fontFamily: fonts.medium, fontSize: 12, marginTop: 6 },
  right: { alignItems: "flex-end", gap: 8 }, total: { color: palette.text, fontFamily: fonts.semiBold, fontSize: 13 },
  pressed: { opacity: 0.7 }, error: { color: "#FFB1B1", fontSize: 13, marginHorizontal: 22, marginBottom: 8 },
});
