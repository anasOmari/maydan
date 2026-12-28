import '../../../core/api.dart';

/// Repository interface (DIP): presentation/application depend on this,
/// never on the API directly. Repositories are the only layer calling Api.
abstract interface class KycRepository {
  Future<Map<String, dynamic>> me();
  Future<Map<String, dynamic>> submit({
    required String docType,
    required String fileUrl,
  });
}

class ApiKycRepository implements KycRepository {
  const ApiKycRepository();

  @override
  Future<Map<String, dynamic>> me() => Api.kycMe();

  @override
  Future<Map<String, dynamic>> submit({
    required String docType,
    required String fileUrl,
  }) {
    return Api.submitKycDocument(docType: docType, fileUrl: fileUrl);
  }
}
