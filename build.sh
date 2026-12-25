#!/usr/bin/env bash
# APK 만들기 (Ubuntu 24.04, 안드로이드 스튜디오 없이).
#   sudo apt-get install -y aapt apksigner zipalign dalvik-exchange android-sdk-platform-23 openjdk-21-jdk
#   Node 20 이상
# 서명 열쇠: signing/release.jks (비밀번호는 signing/password.txt). 없으면 새로 만든다.
# 열쇠가 바뀌면 이미 설치한 앱 위에 업데이트할 수 없으니 signing 폴더를 꼭 보관할 것.
# 새 버전을 낼 때: AndroidManifest.xml 의 versionCode 를 1 올리고 versionName 을 바꾼다.
# 자바 코드는 자바 8 문법까지만, 람다와 메서드 참조(::) 없이 쓴다(dx 가 풀어 주지 못함).
# 3D 화면 소스는 web/ 에 있고, web/build.mjs 가 묶어서 app/src/main/assets/app 에 넣는다.
set -euo pipefail
cd "$(dirname "$0")"
API=15-robolectric-13954326
JAR=${ANDROID_API_JAR:-$HOME/.cache/glbviewer/android-all-$API.jar}
RES_JAR=/usr/lib/android-sdk/platforms/android-23/android.jar
SRC=app/src/main; OUT=${BUILD_DIR:-build}; KEYS=${SIGNING_DIR:-signing}
VERSION=$(sed -n 's/.*versionName="\([^"]*\)".*/\1/p' $SRC/AndroidManifest.xml)

if [ ! -f "$JAR" ]; then # 안드로이드 15 API (AOSP 빌드, Apache-2.0). 컴파일할 때만 쓰고 앱에는 안 들어간다.
  mkdir -p "$(dirname "$JAR")"
  curl -fSL -o "$JAR.part" "https://repo1.maven.org/maven2/org/robolectric/android-all/$API/android-all-$API.jar"
  mv "$JAR.part" "$JAR"
fi
(cd web && { [ -d node_modules ] || npm ci; } && node build.mjs)

rm -rf "$OUT/gen" "$OUT/classes" "$OUT/dex"; mkdir -p "$OUT"/{gen,classes,dex}
aapt package -f -m -J "$OUT/gen" -M $SRC/AndroidManifest.xml -S $SRC/res -A $SRC/assets -I $RES_JAR \
  -0 wasm -F "$OUT/unaligned.apk"
# java.* 는 안드로이드 것으로만 컴파일한다. PC 자바로 하면 휴대폰에 없는 클래스(람다용
# LambdaMetafactory 등)를 써도 빌드가 통과하고, 앱은 켜자마자 꺼진다(첫 시험판이 그랬다).
CORE="$OUT/android-core.jar"
if [ ! -f "$CORE" ]; then
  python3 -I -c 'import sys,zipfile as z
i=z.ZipFile(sys.argv[1]); o=z.ZipFile(sys.argv[2],"w")
[o.writestr(n,i.read(n)) for n in i.namelist() if n.startswith(("java/","javax/")) and n.endswith(".class")]
o.close()' "$RES_JAR" "$CORE"
fi
javac -encoding UTF-8 -source 8 -target 8 -Xlint:-options -bootclasspath "$CORE" -classpath "$JAR" -d "$OUT/classes" \
  $(find $SRC/java "$OUT/gen" -name '*.java')
dalvik-exchange --dex --min-sdk-version=26 --output="$OUT/dex/classes.dex" "$OUT/classes"
if grep -aq "Ljava/lang/invoke/" "$OUT/dex/classes.dex"; then echo "오류: 람다가 남아 있어 휴대폰에서 꺼집니다" >&2; exit 1; fi
(cd "$OUT/dex" && aapt add ../unaligned.apk classes.dex >/dev/null)
zipalign -f 4 "$OUT/unaligned.apk" "$OUT/aligned.apk"

if [ ! -f "$KEYS/release.jks" ]; then
  mkdir -p "$KEYS"; (umask 077; head -c 24 /dev/urandom | base64 | tr -d '/+=\n' > "$KEYS/password.txt")
  keytool -genkeypair -keystore "$KEYS/release.jks" -storetype PKCS12 -alias glbviewer -keyalg RSA -keysize 3072 \
    -validity 12000 -dname "CN=GLB Viewer" -storepass:file "$KEYS/password.txt"
fi
apksigner sign --ks "$KEYS/release.jks" --ks-pass "file:$KEYS/password.txt" --v1-signing-enabled false \
  --out "$OUT/GLB-viewer-$VERSION.apk" "$OUT/aligned.apk"
apksigner verify --verbose "$OUT/GLB-viewer-$VERSION.apk" | head -5
ls -l "$OUT/GLB-viewer-$VERSION.apk"
