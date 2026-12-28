import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import '../../../core/theme/app_theme.dart';
import '../application/auth_providers.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _phoneCtrl = TextEditingController(text: '+96279');
  final _codeCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    final phone = ref.read(authProvider).phone;
    if (phone != null && phone.isNotEmpty) _phoneCtrl.text = phone;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) ref.read(authProvider.notifier).resetForm();
    });
  }

  @override
  void dispose() {
    _phoneCtrl.dispose();
    _codeCtrl.dispose();
    super.dispose();
  }

  void _show(String msg) {
    if (mounted) {
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(msg)));
    }
  }

  Future<void> _sendCode() async {
    final error = await ref
        .read(authProvider.notifier)
        .requestOtp(_phoneCtrl.text.trim());
    if (!mounted) return;
    _show(error ?? 'انبعث الرمز — ببيئة التطوير بيظهر بترمنال السيرفر');
  }

  Future<void> _verify() async {
    final error = await ref.read(authProvider.notifier).verifyOtp(
          _phoneCtrl.text.trim(),
          _codeCtrl.text.trim(),
        );
    if (!mounted) return;
    if (error != null) {
      _show(error);
      return;
    }
    _show('تم تسجيل الدخول ✓ ${ref.read(authProvider).phone ?? ''}');
    Navigator.pop(context, true);
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('تسجيل الدخول')),
      body: ListView(
        padding: const EdgeInsets.all(AppSpacing.lg),
        children: [
          const Icon(Icons.phone_android, size: 56),
          const SizedBox(height: AppSpacing.lg),
          Text('ادخل برقم هاتفك',
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.headlineSmall),
          const SizedBox(height: AppSpacing.sm),
          const Text('رح نبعثلك رمز تحقق OTP، بدون كلمة سر.',
              textAlign: TextAlign.center),
          if (auth.sessionMessage != null) ...[
            const SizedBox(height: AppSpacing.md),
            Text(
              auth.sessionMessage!,
              textAlign: TextAlign.center,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
          ],
          const SizedBox(height: AppSpacing.xl),
          TextField(
            controller: _phoneCtrl,
            keyboardType: TextInputType.phone,
            textDirection: TextDirection.ltr,
            decoration: const InputDecoration(
              labelText: 'رقم الهاتف (+9627xxxxxxxx)',
              prefixIcon: Icon(Icons.phone),
            ),
          ),
          const SizedBox(height: AppSpacing.lg),
          FilledButton.icon(
            icon: const Icon(Icons.sms),
            label: Text(auth.busy && !auth.codeSent
                ? 'جاري الإرسال…'
                : (auth.codeSent ? 'إعادة إرسال الرمز' : 'ابعت رمز التحقق')),
            onPressed: auth.busy ? null : _sendCode,
          ),
          if (auth.codeSent) ...[
            const SizedBox(height: 28),
            TextField(
              controller: _codeCtrl,
              keyboardType: TextInputType.number,
              textDirection: TextDirection.ltr,
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 24, letterSpacing: 6),
              decoration: const InputDecoration(
                labelText: 'رمز التحقق',
                prefixIcon: Icon(Icons.lock),
              ),
            ),
            const SizedBox(height: AppSpacing.lg),
            FilledButton.icon(
              icon: const Icon(Icons.verified_user),
              label: Text(auth.busy ? 'جاري التحقق…' : 'تحقق وادخل'),
              onPressed: auth.busy ? null : _verify,
            ),
          ],
        ],
      ),
    );
  }
}
