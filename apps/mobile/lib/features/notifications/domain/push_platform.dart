import 'package:flutter/foundation.dart';

/// Supported push notification platforms accepted by POST /notifications/push-token.
enum PushPlatform {
  android('android'),
  ios('ios'),
  web('web');

  final String apiValue;
  const PushPlatform(this.apiValue);
}

PushPlatform detectCurrentPushPlatform() {
  if (kIsWeb) return PushPlatform.web;
  switch (defaultTargetPlatform) {
    case TargetPlatform.iOS:
    case TargetPlatform.macOS:
      return PushPlatform.ios;
    case TargetPlatform.android:
    case TargetPlatform.fuchsia:
    case TargetPlatform.linux:
    case TargetPlatform.windows:
      return PushPlatform.android;
  }
}
