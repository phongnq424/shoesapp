import React, { useContext, useRef, useState } from "react";
import { FlatList, Image, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import axios from "axios";
import { MyContext } from "../src/MyContext";
import { fonts, Text, TextInput } from "../src/Typography";
import { AppScreen, CatalogCard, PageHeading, palette, StateMessage } from "../src/CommerceUI";

export default function Search() {
  const { Localhost } = useContext(MyContext);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [status, setStatus] = useState("idle");
  const [message, setMessage] = useState("");
  const [photo, setPhoto] = useState(null);
  const [photoHint, setPhotoHint] = useState("");
  const requestVersion = useRef(0);

  const search = async () => {
    const term = query.trim();
    if (term.length < 3) { setMessage("Enter at least 3 characters to search."); return; }
    const version = ++requestVersion.current;
    setMessage(""); setPhoto(null); setPhotoHint(""); setStatus("loading");
    try {
      const response = await axios.get(`${Localhost}search.php`, { params: { key: term } });
      if (version !== requestVersion.current) return;
      const next = Array.isArray(response.data) ? response.data : [];
      setResults(next);
      setStatus(next.length ? "results" : "empty");
    } catch {
      if (version === requestVersion.current) setStatus("error");
    }
  };

  const searchPhoto = async () => {
    try {
      const selection = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.65,
        base64: true,
      });
      if (selection.canceled) return;
      const asset = selection.assets?.[0];
      if (!asset?.base64 || asset.base64.length > 5_600_000) {
        setMessage("Choose a photo smaller than 4 MB.");
        return;
      }
      const version = ++requestVersion.current;
      setQuery(""); setMessage(""); setPhoto(asset.uri); setPhotoHint("");
      setResults([]); setStatus("loading-image");
      try {
        const response = await axios.post(`${Localhost}search-by-image.php`,
          { image: asset.base64 }, { timeout: 90_000 });
        if (version !== requestVersion.current) return;
        const next = Array.isArray(response.data?.results) ? response.data.results : [];
        const analysis = response.data?.analysis;
        setPhotoHint(analysis?.shoe === false
          ? "We could not clearly identify a shoe; these are the closest visual matches."
          : typeof analysis?.summary === "string" ? analysis.summary : "");
        setResults(next);
        setStatus(next.length ? "results" : "empty");
      } catch (error) {
        if (version !== requestVersion.current) return;
        setMessage(error.response?.data?.code === "INVALID_SEARCH_IMAGE"
          ? "This photo could not be read. Choose another image."
          : error.response?.data?.code === "IMAGE_MODEL_MISSING"
            ? "Photo search is being prepared. Please try again later."
            : "Photo search is unavailable. Check your connection and try again.");
        setStatus("error");
      }
    } catch {
      setMessage("Could not open your photos. Please try again.");
    }
  };

  const clearPhoto = () => {
    requestVersion.current += 1;
    setPhoto(null); setPhotoHint(""); setResults([]); setMessage(""); setStatus("idle");
  };

  return <AppScreen>
    <PageHeading eyebrow="FIND YOUR FIT" title="Search shoes" description="Search by model, style or material." />
    <View style={styles.searchBar}>
      <Ionicons name="search-outline" size={21} color={palette.muted} />
      <TextInput accessibilityLabel="Search shoes" autoCapitalize="none" autoCorrect={false}
        returnKeyType="search" onSubmitEditing={search} onChangeText={(text) => {
          requestVersion.current += 1; setQuery(text); setPhoto(null); setPhotoHint(""); setMessage(""); setResults([]); setStatus("idle");
        }}
        placeholder="What are you looking for?" placeholderTextColor={palette.muted} style={styles.input} value={query} />
      {query ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => {
        requestVersion.current += 1; setQuery(""); setResults([]); setStatus("idle");
      }} style={styles.iconButton}>
        <Ionicons name="close-circle" size={20} color={palette.muted} /></Pressable> : null}
      <Pressable accessibilityRole="button" accessibilityLabel="Run search" onPress={search} style={styles.searchButton}>
        <Ionicons name="arrow-forward" size={20} color={palette.background} /></Pressable>
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel="Search shoes by photo"
      accessibilityState={{ busy: status === "loading-image" }} onPress={searchPhoto}
      style={({ pressed }) => [styles.photoButton, pressed && styles.pressed]}>
      <Ionicons name="image-outline" size={20} color={palette.mint} />
      <Text style={styles.photoButtonText}>Search by photo</Text>
      <Ionicons name="arrow-forward" size={17} color={palette.mint} />
    </Pressable>
    {photo ? <View style={styles.photoPreview}>
      <Image accessibilityLabel="Selected photo" source={{ uri: photo }} style={styles.previewImage} />
      <View style={styles.previewCopy}>
        <Text style={styles.previewTitle}>Your photo</Text>
        <Text style={styles.previewHint}>Showing visually similar shoes from our catalog</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Remove selected photo"
        onPress={clearPhoto} style={styles.removePhoto}>
        <Ionicons name="close" size={21} color={palette.text} />
      </Pressable>
    </View> : null}
    {photoHint ? <Text style={styles.photoHint}>{photoHint}</Text> : null}
    {message ? <Text accessibilityRole="alert" style={styles.validation}>{message}</Text> : null}
    {status === "results" ? <FlatList data={results} keyExtractor={(item) => String(item.id)}
      numColumns={2} contentContainerStyle={styles.results}
      ListHeaderComponent={<Text style={styles.count}>{photo ? "Similar shoes · " : ""}{results.length} result{results.length === 1 ? "" : "s"}</Text>}
      renderItem={({ item }) => <View style={styles.cell}><CatalogCard product={item} /></View>} /> :
      <StateMessage loading={status === "loading" || status === "loading-image"}
        icon={status === "error" ? "cloud-offline-outline" : "search-outline"}
        title={status === "idle" ? "Ready when you are" : status === "loading-image" ? "Comparing your photo" : status === "loading" ? "Searching" : status === "empty" ? "No matches yet" : "Search unavailable"}
        description={status === "idle" ? "Type a name or choose a photo of a shoe." : status === "loading-image" ? "The first photo search may take a little longer." : status === "empty" ? (photo ? "Try a clearer photo showing one shoe." : "Try another model or a broader word.") : ""}
        action={status === "error" ? (photo ? "Choose another photo" : "Try again") : null}
        onAction={photo ? searchPhoto : search} />}
  </AppScreen>;
}

const styles = StyleSheet.create({
  searchBar: { alignItems: "center", backgroundColor: palette.surface, borderColor: palette.border, borderRadius: 14, borderWidth: 1, flexDirection: "row", marginHorizontal: 22, minHeight: 54, paddingLeft: 14 },
  photoButton: { alignItems: "center", backgroundColor: palette.surface, borderColor: palette.border, borderRadius: 14, borderWidth: 1,
    flexDirection: "row", gap: 10, marginHorizontal: 22, marginTop: 12, minHeight: 50, paddingHorizontal: 15 },
  photoButtonText: { color: palette.mint, flex: 1, fontFamily: fonts.semiBold, fontSize: 14 },
  photoPreview: { alignItems: "center", backgroundColor: palette.surface, borderRadius: 14, flexDirection: "row", gap: 12,
    marginHorizontal: 22, marginTop: 12, padding: 9 },
  previewImage: { borderRadius: 9, height: 60, width: 60 },
  previewCopy: { flex: 1 },
  previewTitle: { color: palette.text, fontFamily: fonts.semiBold, fontSize: 13 },
  previewHint: { color: palette.muted, fontSize: 11, lineHeight: 15, marginTop: 3 },
  photoHint: { color: palette.muted, fontSize: 12, lineHeight: 18, marginHorizontal: 23, marginTop: 10 },
  removePhoto: { alignItems: "center", height: 38, justifyContent: "center", width: 38 },
  pressed: { opacity: 0.7 },
  input: { color: palette.text, flex: 1, fontSize: 15, minHeight: 52, paddingHorizontal: 11 },
  iconButton: { alignItems: "center", justifyContent: "center", minHeight: 44, minWidth: 36 },
  searchButton: { alignItems: "center", backgroundColor: palette.mint, borderRadius: 11, height: 42, justifyContent: "center", marginRight: 5, width: 44 },
  validation: { color: "#FFB1B1", fontSize: 12, marginHorizontal: 23, marginTop: 9 },
  results: { paddingBottom: 30 }, count: { color: palette.muted, fontFamily: fonts.medium, fontSize: 13, paddingHorizontal: 22, paddingVertical: 14 },
  cell: { width: "50%" },
});
