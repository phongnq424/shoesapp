# Đăng nhập Google và Facebook trên Android/iOS

Google dùng SDK native để lấy ID token. App gửi token tới API `/social-login.php`; API xác minh chữ ký và Web client ID trước khi tạo phiên đăng nhập. Không có callback `localhost`, không cần ADB reverse. Facebook vẫn dùng SDK native.

Khi đăng nhập Google thành công, app lấy URL ảnh hồ sơ Google mới nhất để hiển thị làm avatar mặc định. Nếu người dùng đã tải ảnh riêng lên ShoesApp, ảnh riêng được ưu tiên. Xóa ảnh riêng sẽ hiện lại ảnh Google. Google có thể không cung cấp ảnh; khi đó app dùng biểu tượng mặc định.

## Google trên Android

1. Trong [Google Auth Platform](https://console.cloud.google.com/auth/overview), dùng cùng project đã tạo Web OAuth client. Cấu hình màn hình đồng ý và thêm tài khoản thử nghiệm vào **Test users** nếu app ở chế độ Testing.
2. Tạo OAuth client loại **Android** với package `com.shoesapp.mobile` và SHA-1 của APK debug hiện tại:

   ```text
   5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25
   ```

   Nếu đổi keystore, build release hoặc phát hành qua Google Play, đăng ký thêm SHA-1 của từng chữ ký đó. Kiểm tra SHA-1 của APK bằng `keytool` hoặc [config doctor](https://react-native-google-signin.github.io/docs/setting-up/get-config-file).
3. Trong `.env` ở thư mục gốc, đặt `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` và `GOOGLE_OAUTH_WEB_CLIENT_ID` bằng **cùng Web client ID** thuộc project Google trên. Không cần Client Secret hay redirect URI cho luồng này. Đặt `EXPO_PUBLIC_API_URL` thành IP LAN của laptop, ví dụ `http://192.168.1.2:3000/`; điện thoại và laptop cùng Wi-Fi.
4. Chạy `npm run server:dev`, build và cài lại APK. SDK Google là mã native nên chỉ tải lại Metro không đủ. Không cần ghép điện thoại với ADB để đăng nhập.

Web client ID có thể hiện trong app; **không** đưa Client Secret vào biến `EXPO_PUBLIC_`. Server xác minh ID token theo Web client ID, không tin dữ liệu tài khoản do app gửi trực tiếp. Xem [hướng dẫn Google về xác minh token ở backend](https://developers.google.com/identity/sign-in/android/backend-auth).

## Google trên iOS

1. Trong **Google Cloud Console → Google Auth Platform → Clients**, tạo OAuth client loại **iOS** ở cùng project với Web client đang dùng. Nhập bundle ID `com.shoesapp.mobile`.
2. Đặt iOS Client ID (dạng `....apps.googleusercontent.com`) vào `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` trong `.env`. Giữ `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` và `GOOGLE_OAUTH_WEB_CLIENT_ID` bằng cùng Web client ID hiện tại; server vẫn xác minh token theo Web client ID. Expo config plugin tự đăng ký URL scheme từ iOS Client ID. Nếu build bằng EAS, bảo đảm biến này có mặt trong môi trường build.
3. Prebuild và build lại iOS app trên macOS hoặc EAS Build, rồi cài bản mới lên iPhone; Metro reload không thể thêm URL scheme native. iPhone phải truy cập được API qua `EXPO_PUBLIC_API_URL`. Khi phát hành cần API HTTPS ổn định.

Xem [hướng dẫn Expo](https://docs.expo.dev/guides/google-authentication/) và [cấu hình SDK](https://react-native-nitro-google-sign-in.github.io/docs/setup/expo/). SDK native này không chạy trong Expo Go.

Nếu tài khoản ShoesApp đã tồn tại với cùng email, hãy đăng nhập bằng cách cũ rồi vào **My profile → Link another sign-in method** để liên kết Google. API không tự gộp hai tài khoản theo email.

## Facebook

Facebook yêu cầu Meta App ID, Client Token cho app và App Secret cho API. Điền `EXPO_PUBLIC_FACEBOOK_APP_ID`, `EXPO_PUBLIC_FACEBOOK_CLIENT_TOKEN`, `FACEBOOK_APP_ID`, `FACEBOOK_APP_SECRET` vào `.env`. Chỉ App Secret là bí mật, không đặt trong biến `EXPO_PUBLIC_`. Trên iOS, app dùng Limited Login; API kiểm tra chữ ký JWT và nonce. Trên Android, API xác minh access token qua Meta `debug_token`. Xem [Meta Android](https://developers.facebook.com/docs/facebook-login/android/) và [Meta iOS](https://developers.facebook.com/docs/facebook-login/ios/).

Khi đăng nhập Facebook thành công, app dùng ảnh hồ sơ Facebook làm avatar mặc định và lấy lại ảnh mỗi lần đăng nhập. Ảnh người dùng tự tải lên ShoesApp vẫn được ưu tiên. Android lấy URL ảnh từ Graph API đã xác minh; iOS Limited Login dùng ảnh trong profile SDK hoặc token nếu Meta cung cấp. URL ảnh Facebook có thể hết hạn, nên app không lưu URL này làm avatar vĩnh viễn.

## Database và development build

Database đang dùng cần bảng `social_identities`. Chạy [`server/sql/004_social_login.sql`](../server/sql/004_social_login.sql) bằng tài khoản MySQL có quyền `CREATE` và `REFERENCES`. Tài khoản MySQL `shoesapp` hiện không có quyền `CREATE`.

SDK Google và Facebook cần development build; Expo Go không chứa các module native này. Sau khi thay đổi plugin hoặc client ID, build lại app. [Tài liệu Expo](https://docs.expo.dev/guides/google-authentication/).
