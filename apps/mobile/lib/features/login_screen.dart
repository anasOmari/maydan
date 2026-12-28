import 'package:material_ui/material_ui.dart';
import '../core/api.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  final phoneCtrl = TextEditingController(text: Api.phone ?? '+96279');
  final codeCtrl = TextEditingController();
  bool codeSent = false;
  bool busy = false;

  void show(String msg) {
    if (mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(msg)));
    }
  }

  Future<void> sendCode() async {
    final phone = phoneCtrl.text.trim();
    if (!phone.startsWith('+962') || phone.length < 12) {
      show('اكتب رقم أردني كامل بصيغة +9627xxxxxxxx');
      return;
    }
    setState(() => busy = true);
    try {
      await Api.requestOtp(phone);
      if (!mounted) return;
      setState(() => codeSent = true);
      show('انبعث الرمز — ببيئة التطوير بيظهر بترمنال السيرفر');
    } catch (e) {
      show('$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  Future<void> verify() async {
    final phone = phoneCtrl.text.trim();
    final code = codeCtrl.text.trim();
    if (code.isEmpty) {
      show('اكتب رمز التحقق أولًا');
      return;
    }
    setState(() => busy = true);
    try {
      await Api.verifyOtp(phone, code);
      final me = await Api.me();
      if (!mounted) return;
      show('تم تسجيل الدخول ✓ ${me['phone'] ?? phone}');
      Navigator.pop(context, true);
    } catch (e) {
      show('$e');
    } finally {
      if (mounted) setState(() => busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('تسجيل الدخول')),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          const Icon(Icons.phone_android, size: 56),
          const SizedBox(height: 16),
          Text('ادخل برقم هاتفك',
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height: 8),
          const Text('رح نبعثلك رمز تحقق OTP، بدون كلمة سر.',
              textAlign: TextAlign.center),
          const SizedBox(height: 24),
          TextField(
            controller: phoneCtrl,
            keyboardType: TextInputType.phone,
            textDirection: TextDirection.ltr,
            decoration: const InputDecoration(
              labelText: 'رقم الهاتف (+9627xxxxxxxx)',
              border: OutlineInputBorder(),
              prefixIcon: Icon(Icons.phone),
            ),
          ),
          const SizedBox(height: 16),
          FilledButton.icon(
            icon: const Icon(Icons.sms),
            label: Text(busy && !codeSent
                ? 'جاري الإرسال…'
                : (codeSent ? 'إعادة إرسال الرمز' : 'ابعت رمز التحقق')),
            onPressed: busy ? null : sendCode,
          ),
          if (codeSent) ...[
            const SizedBox(height: 28),
            TextField(
              controller: codeCtrl,
              keyboardType: TextInputType.number,
              textDirection: TextDirection.ltr,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 24, letterSpacing: 6),
              decoration: const InputDecoration(
                labelText: 'رمز التحقق',
                border: OutlineInputBorder(),
                prefixIcon: Icon(Icons.lock),
              ),
            ),
            const SizedBox(height: 16),
            FilledButton.icon(
              icon: const Icon(Icons.verified_user),
              label: Text(busy ? 'جاري التحقق…' : 'تحقق وادخل'),
              onPressed: busy ? null : verify,
            ),
          ],
        ],
      ),
    );
  }
}
