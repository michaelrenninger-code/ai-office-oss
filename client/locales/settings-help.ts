// AI Office application-owned translations for the existing contextual help.
// Keys are the already supported help routes; this file registers no routes.
export type SettingsHelpTopic = readonly [title: string, purpose: string, example: string, caution: string];
export type SettingsHelpLabels = readonly [label: string, short: string, steps: string, example: string, limits: string];
type LocalizedHelp = { readonly labels: SettingsHelpLabels; readonly topics: Readonly<Record<string, SettingsHelpTopic | undefined>> };

export const additionalSettingsHelp: Readonly<Record<string, LocalizedHelp | undefined>> = {
  "es": {
    "labels": [
      "Ayuda de esta página",
      "Ayuda",
      "Cómo proceder",
      "Ejemplo práctico",
      "Guardado y límites"
    ],
    "topics": {
      "/settings/automation/schedules": [
        "Tareas programadas",
        "En Tareas, abre una programación para consultar su regla, zona horaria y próxima ejecución; con permiso puedes pausarla o reanudarla. En Ejecuciones, filtra por programación, resultado y período y abre un registro para ver sus detalles. En Configuración, consulta los ajustes del trabajo.",
        "Comprueba la próxima revisión diaria de leads y después su resultado en Ejecuciones. Gestiona las propuestas de IA en la vista de acciones existente.",
        "Las reglas Cron y los ajustes de ejecución se definen en el código y aquí son de solo lectura. Los interruptores de agentes pueden reajustar sus programaciones. No es un editor de nuevos desencadenantes, condiciones o reglas de correo."
      ],
      "/settings/models": [
        "Servicios de modelos de IA",
        "Consulta y administra los servicios de modelos disponibles y su configuración.",
        "Un agente necesita un servicio de modelos disponible para realizar una evaluación.",
        "Cambiar claves o proveedores afecta a la disponibilidad. El uso de modelos puede generar costes."
      ],
      "/settings/skills": [
        "Skills",
        "Para crear un skill, elige Nuevo en la biblioteca o importa un ZIP con SKILL.md. Para ampliar uno existente, ábrelo, elige Editar, sube archivos al área de trabajo o arrástralos a una carpeta y guarda una nueva versión. SKILL.md define el nombre y la descripción.",
        "Añade un archivo de referencia a un skill de evaluación de leads. Para sustituir el paquete completo, usa Importar nueva versión en el mismo skill, no crees otro. Las vinculaciones muestran asignaciones, no sirven para subir archivos de trabajo.",
        "La vinculación global se guarda inmediatamente y afecta a futuras ejecuciones. Cada guardado o importación crea una nueva versión; las anteriores se pueden comparar, exportar y restaurar como otra versión. En caso de conflicto, conserva tu borrador antes de cargar la última versión."
      ],
      "/settings/usage": [
        "Uso de IA",
        "Consulta el resumen de uso de los servicios de modelos.",
        "Revisa el consumo antes de activar otros agentes.",
        "Es un resumen de uso, no una configuración de modelos ni una garantía de servicio gratuito."
      ],
      "/settings/database-explorer": [
        "Explorador de bases de datos",
        "Selecciona una conexión, busca una tabla por nombre y ábrela. Los campos, tipos y relaciones describen la estructura existente.",
        "Consulta la estructura de empresas o contactos; para editar sus datos abre Empresas o Contactos, según tus permisos.",
        "Esta vista solo lee la estructura; no edita registros ni el esquema."
      ],
      "/settings/file-storage": [
        "Almacenamiento de archivos",
        "Consulta los almacenes registrados, su configuración, uso y estado.",
        "Comprueba qué almacén está asociado a los campos de archivo y si está configurado correctamente.",
        "No es un gestor de archivos ni un editor del esquema. La configuración se define en el código; una comprobación de almacenamiento es un diagnóstico técnico real."
      ],
      "/settings/general": [
        "Configuración de negocio",
        "Administra los valores predeterminados (moneda, zona horaria, idioma de trabajo de IA y regla del pool de leads), recordatorios y notificaciones. Usa el botón Guardar correspondiente.",
        "Consulta la regla del pool junto al umbral de inactividad para entender cuándo un lead vuelve al pool. Los recordatorios se guardan en la segunda sección.",
        "Las dos secciones se guardan por separado. Los valores afectan a los procesos CRM correspondientes; la regla del pool también puede afectar a su programación."
      ],
      "/settings/approval-flow": [
        "Reglas de aprobación",
        "El diagrama muestra los estados y transiciones permitidas. Las tarjetas indican quién realiza cada transición. La configuración de responsables de aprobación está disponible por separado.",
        "Sigue una solicitud hasta su decisión y lee la explicación de la tarjeta correspondiente.",
        "El diagrama describe el flujo existente; no es un editor de flujos arbitrarios. Cambiar responsables afecta a aprobaciones reales."
      ],
      "/settings/users": [
        "Usuarios",
        "Consulta la administración de usuarios y las funciones asignadas.",
        "Comprueba qué función tiene un usuario.",
        "Los cambios pueden afectar al acceso y a la seguridad de las cuentas."
      ],
      "/settings/roles": [
        "Roles y permisos",
        "Consulta el acceso a páginas, operaciones y ámbitos de datos de los roles.",
        "Comprueba si un rol puede ver empresas o contactos.",
        "Los cambios pueden conceder o retirar acceso a datos."
      ],
      "/settings/authentication": [
        "Autenticación",
        "Consulta los métodos de inicio de sesión, registro, contraseña y sesión. Las guías disponibles explican cada método.",
        "Comprueba si un método está disponible antes de invitar a usuarios a utilizarlo. La seguridad personal se administra en la propia cuenta.",
        "Esta configuración de sistema es de solo lectura; una guía no significa que el proveedor esté habilitado. Las reglas del servidor requieren la configuración prevista."
      ],
      "/me/security": [
        "Seguridad de la cuenta",
        "Consulta las opciones de seguridad y los métodos de inicio de sesión ofrecidos para tu cuenta.",
        "Revisa tu propia seguridad sin cambiar las reglas de todos los usuarios.",
        "Los cambios personales pueden afectar a tu próximo inicio de sesión. Las reglas generales se muestran en Autenticación."
      ],
      "/settings/api-keys": [
        "Claves API",
        "Consulta la administración de claves de las interfaces autorizadas.",
        "Revisa qué claves puedes administrar.",
        "Las claves son confidenciales; crear o revocar una clave afecta al acceso de las integraciones."
      ],
      "/settings/notifications": [
        "Notificaciones",
        "Consulta las opciones de notificación disponibles.",
        "Revisa las opciones de notificación del CRM.",
        "Los cambios de configuración pueden afectar a la entrega de notificaciones."
      ],
      "/settings/mail": [
        "Configuración de correo",
        "Consulta los ajustes administrativos de correo existentes.",
        "Revisa los ajustes que ofrece el módulo de correo instalado.",
        "Los cambios en cuentas, credenciales o proveedores pueden afectar al acceso y al envío."
      ],
      "/me/mail": [
        "Cuentas de correo personales",
        "Consulta tus cuentas de correo y su configuración.",
        "Comprueba si una cuenta está conectada.",
        "Los cambios de credenciales pueden afectar a la conexión; el envío de correo es una acción real."
      ],
      "/me/api-keys": [
        "Claves API personales",
        "Consulta la administración de tus propias claves de acceso a interfaces.",
        "Revisa las opciones disponibles.",
        "Mantén las claves en secreto; revocarlas puede interrumpir integraciones."
      ],
      "/me/preferences": [
        "Preferencias",
        "Configura el idioma y la apariencia del navegador.",
        "Compara los modos claro y oscuro y las densidades disponibles.",
        "Estas preferencias no cambian la lógica de negocio ni los registros del CRM."
      ]
    }
  },
  "fr": {
    "labels": [
      "Aide de cette page",
      "Aide",
      "Mode d’emploi",
      "Exemple pratique",
      "Enregistrement et limites"
    ],
    "topics": {
      "/settings/automation/schedules": [
        "Tâches planifiées",
        "Dans Tâches, ouvrez une planification pour consulter sa règle, son fuseau horaire et sa prochaine exécution. Les utilisateurs autorisés peuvent la suspendre ou la reprendre. Dans Exécutions, filtrez par planification, résultat et période, puis ouvrez un résultat. Dans Configuration, consultez les paramètres des tâches.",
        "Vérifiez la prochaine analyse quotidienne des prospects, puis son résultat dans Exécutions. Traitez les suggestions IA dans la vue Actions existante.",
        "Les règles Cron et les paramètres d’exécution sont définis dans le code et accessibles en lecture seule. Les interrupteurs des agents peuvent réajuster leurs planifications. Ce n’est pas un éditeur de déclencheurs, conditions ou règles de courrier arbitraires."
      ],
      "/settings/models": [
        "Services de modèles IA",
        "Consultez et gérez les services de modèles disponibles et leur configuration.",
        "Un agent a besoin d’un service de modèles disponible pour produire une évaluation.",
        "Modifier les clés ou les fournisseurs peut affecter la disponibilité. L’utilisation des modèles peut entraîner des coûts."
      ],
      "/settings/skills": [
        "Skills",
        "Pour créer un skill, choisissez Nouveau dans la bibliothèque ou importez un ZIP contenant SKILL.md. Pour compléter un skill, ouvrez-le, choisissez Modifier, téléversez des fichiers dans l’espace de travail ou déposez-les dans un dossier, puis enregistrez une nouvelle version. SKILL.md définit son nom et sa description.",
        "Ajoutez un fichier de référence à un skill d’évaluation des prospects. Pour remplacer un paquet complet, utilisez Importer une nouvelle version sur le même skill plutôt que d’en créer un autre. Les rattachements indiquent les affectations, pas les fichiers de travail.",
        "Le rattachement global est enregistré immédiatement et s’applique aux exécutions futures. Chaque enregistrement ou import crée une version; les anciennes restent comparables, exportables et restaurables sous forme de nouvelle version. En cas de conflit, conservez vos modifications avant de charger la dernière version."
      ],
      "/settings/usage": [
        "Utilisation de l’IA",
        "Consultez le tableau d’utilisation des services de modèles.",
        "Vérifiez la consommation avant d’activer d’autres agents.",
        "Il s’agit d’un aperçu de l’utilisation, non d’une configuration de modèles ni d’une garantie de gratuité."
      ],
      "/settings/database-explorer": [
        "Explorateur de base de données",
        "Sélectionnez une connexion, recherchez une table par son nom et ouvrez-la. Les champs, types et relations décrivent la structure existante.",
        "Consultez la structure des entreprises ou des contacts; pour modifier leurs données, ouvrez Entreprises ou Contacts selon vos droits.",
        "Cette vue lit la structure; elle ne modifie ni les enregistrements ni le schéma."
      ],
      "/settings/file-storage": [
        "Stockage de fichiers",
        "Consultez les stockages enregistrés, leur configuration, leur utilisation et leur état.",
        "Vérifiez le stockage associé aux champs de fichiers et si sa configuration est complète.",
        "Ce n’est ni un gestionnaire de fichiers ni un éditeur de schéma. La configuration est définie dans le code; un contrôle du stockage est un véritable diagnostic technique."
      ],
      "/settings/general": [
        "Configuration métier",
        "Gérez les valeurs par défaut (devise, fuseau horaire, langue de travail de l’IA et règle du vivier de prospects), les rappels et notifications. Utilisez le bouton Enregistrer correspondant.",
        "Consultez ensemble la règle du vivier et le seuil d’inactivité pour comprendre le retour d’un prospect au vivier. Les rappels sont enregistrés dans la deuxième section.",
        "Les deux sections sont enregistrées séparément. Les valeurs s’appliquent aux processus CRM concernés; la règle du vivier peut aussi affecter sa planification."
      ],
      "/settings/approval-flow": [
        "Règles d’approbation",
        "Le diagramme montre les états et transitions autorisés. Les cartes indiquent qui réalise chaque transition. La configuration des approbateurs est accessible séparément.",
        "Suivez une demande jusqu’à la décision et consultez la carte explicative correspondante.",
        "Le diagramme décrit le processus existant; ce n’est pas un éditeur de workflows arbitraires. Modifier les approbateurs affecte les approbations réelles."
      ],
      "/settings/users": [
        "Utilisateurs",
        "Consultez la gestion des utilisateurs et les rôles attribués.",
        "Vérifiez le rôle attribué à un utilisateur.",
        "Les modifications peuvent affecter l’accès et la sécurité des comptes."
      ],
      "/settings/roles": [
        "Rôles et autorisations",
        "Consultez les accès aux pages, opérations et périmètres de données des rôles.",
        "Vérifiez si un rôle peut voir les entreprises ou les contacts.",
        "Les modifications peuvent accorder ou retirer l’accès aux données."
      ],
      "/settings/authentication": [
        "Authentification",
        "Consultez les méthodes de connexion, d’inscription, de mot de passe et les règles de session. Les guides disponibles expliquent leur configuration.",
        "Vérifiez la disponibilité d’une méthode avant d’inviter les utilisateurs. La sécurité personnelle se gère dans son propre compte.",
        "La configuration système est affichée en lecture seule; un guide ne signifie pas qu’un fournisseur est actif. Les règles serveur nécessitent la configuration prévue."
      ],
      "/me/security": [
        "Sécurité du compte",
        "Consultez les options de sécurité et méthodes de connexion disponibles pour votre compte.",
        "Vérifiez votre sécurité personnelle sans modifier les règles des autres utilisateurs.",
        "Les modifications personnelles peuvent affecter votre prochaine connexion. Les règles globales sont affichées sous Authentification."
      ],
      "/settings/api-keys": [
        "Clés API",
        "Consultez la gestion des clés des interfaces autorisées.",
        "Vérifiez les clés que vous pouvez gérer.",
        "Les clés sont confidentielles; les créer ou les révoquer affecte l’accès des intégrations."
      ],
      "/settings/notifications": [
        "Notifications",
        "Consultez les options de notification disponibles.",
        "Vérifiez les options prévues pour le CRM.",
        "Les modifications de configuration peuvent affecter la distribution des notifications."
      ],
      "/settings/mail": [
        "Configuration du courrier",
        "Consultez la configuration administrative du courrier.",
        "Vérifiez les options du module de courrier installé.",
        "Modifier les comptes, identifiants ou fournisseurs peut affecter l’accès et l’envoi."
      ],
      "/me/mail": [
        "Comptes de messagerie personnels",
        "Consultez vos comptes de messagerie et leur configuration.",
        "Vérifiez si un compte est connecté.",
        "Modifier les identifiants peut affecter la connexion; l’envoi de courriers est une action réelle."
      ],
      "/me/api-keys": [
        "Clés API personnelles",
        "Consultez la gestion de vos propres clés d’interface.",
        "Vérifiez les options disponibles.",
        "Gardez vos clés confidentielles; les révoquer peut interrompre des intégrations."
      ],
      "/me/preferences": [
        "Préférences",
        "Configurez la langue et l’apparence de votre navigateur.",
        "Comparez les modes clair et sombre et les densités disponibles.",
        "Ces préférences ne modifient ni la logique métier ni les enregistrements CRM."
      ]
    }
  },
  "id": {
    "labels": [
      "Bantuan halaman ini",
      "Bantuan",
      "Cara menggunakan",
      "Contoh praktis",
      "Penyimpanan dan batasan"
    ],
    "topics": {
      "/settings/automation/schedules": [
        "Tugas terjadwal",
        "Pada Tugas, buka jadwal untuk melihat aturan, zona waktu, dan eksekusi berikutnya. Pengguna berwenang dapat menjeda atau melanjutkan jadwal. Pada Eksekusi, saring menurut jadwal, hasil, dan rentang waktu, lalu buka detailnya. Pada Konfigurasi, lihat pengaturan pekerjaan.",
        "Periksa jadwal pemeriksaan prospek harian berikutnya, lalu hasilnya di Eksekusi. Tangani saran AI yang dihasilkan pada tampilan tindakan yang tersedia.",
        "Aturan Cron dan konfigurasi runtime ditetapkan dalam kode dan hanya dapat dibaca di sini. Sakelar agen dapat menyelaraskan kembali jadwal. Halaman ini bukan editor pemicu, kondisi, atau aturan email baru."
      ],
      "/settings/models": [
        "Layanan model AI",
        "Lihat dan kelola layanan model yang tersedia beserta konfigurasinya.",
        "Agen membutuhkan layanan model yang tersedia untuk melakukan penilaian.",
        "Perubahan kunci atau penyedia dapat memengaruhi ketersediaan. Penggunaan model dapat menimbulkan biaya."
      ],
      "/settings/skills": [
        "Skill",
        "Untuk skill baru, pilih Baru di pustaka atau impor ZIP yang berisi SKILL.md. Untuk melengkapi skill yang ada, buka, pilih Edit, unggah berkas ke ruang kerja atau seret ke folder, lalu simpan versi baru. SKILL.md menentukan nama dan deskripsi.",
        "Tambahkan berkas referensi ke skill penilaian prospek. Untuk mengganti paket lengkap, pilih Impor versi baru pada skill tersebut, bukan membuat skill baru. Pengaitan menunjukkan penugasan, bukan tempat mengunggah berkas kerja.",
        "Pengaitan global langsung disimpan dan berlaku untuk eksekusi berikutnya. Setiap penyimpanan atau impor membuat versi baru; versi lama dapat dibandingkan, diekspor, dan dipulihkan sebagai versi baru. Jika terjadi konflik versi, amankan perubahan draf sebelum memuat versi terbaru."
      ],
      "/settings/usage": [
        "Penggunaan AI",
        "Lihat ringkasan penggunaan layanan model.",
        "Periksa penggunaan sebelum mengaktifkan agen tambahan.",
        "Ini adalah ringkasan penggunaan, bukan konfigurasi model atau jaminan layanan gratis."
      ],
      "/settings/database-explorer": [
        "Penjelajah basis data",
        "Pilih koneksi, cari tabel berdasarkan nama, lalu buka. Nama bidang, tipe, dan relasi menjelaskan struktur sistem.",
        "Lihat struktur tabel perusahaan atau kontak; edit data melalui Perusahaan atau Kontak sesuai izin.",
        "Tampilan ini hanya membaca struktur, tidak mengedit rekaman atau skema."
      ],
      "/settings/file-storage": [
        "Penyimpanan berkas",
        "Lihat lokasi penyimpanan terdaftar, konfigurasi, penggunaan, dan status operasionalnya.",
        "Periksa penyimpanan yang terkait dengan bidang berkas dan kelengkapan konfigurasinya.",
        "Ini bukan pengelola berkas atau editor skema. Konfigurasi ditetapkan dalam kode; pemeriksaan penyimpanan merupakan diagnosis teknis nyata."
      ],
      "/settings/general": [
        "Konfigurasi bisnis",
        "Kelola nilai standar (mata uang, zona waktu, bahasa kerja AI, aturan kumpulan prospek), pengingat, dan notifikasi. Gunakan tombol Simpan pada bagian terkait.",
        "Baca aturan kumpulan prospek dan batas tidak aktif bersama-sama untuk memahami kapan prospek kembali ke kumpulan. Pengingat disimpan pada bagian kedua.",
        "Kedua bagian disimpan secara terpisah. Nilai berlaku pada proses CRM terkait; aturan kumpulan prospek juga dapat memengaruhi jadwalnya."
      ],
      "/settings/approval-flow": [
        "Aturan persetujuan",
        "Diagram menunjukkan status dan transisi persetujuan yang diizinkan. Kartu langkah menjelaskan siapa yang melakukan setiap transisi. Konfigurasi pemberi persetujuan tersedia terpisah.",
        "Ikuti permintaan hingga keputusan pada diagram dan baca kartu langkah terkait.",
        "Diagram menjelaskan alur yang tersedia, bukan editor alur kerja bebas. Perubahan pemberi persetujuan memengaruhi proses persetujuan nyata."
      ],
      "/settings/users": [
        "Pengguna",
        "Lihat pengelolaan pengguna dan peran yang ditetapkan.",
        "Periksa peran yang ditetapkan kepada pengguna.",
        "Perubahan dapat memengaruhi akses dan keamanan akun."
      ],
      "/settings/roles": [
        "Peran dan izin",
        "Lihat akses halaman, operasi bisnis, dan cakupan data setiap peran.",
        "Periksa apakah peran dapat melihat perusahaan atau kontak.",
        "Perubahan dapat memberikan atau mencabut akses data."
      ],
      "/settings/authentication": [
        "Autentikasi",
        "Lihat metode masuk, pendaftaran, kata sandi, dan aturan sesi yang tersedia. Panduan yang tersedia menjelaskan penyiapannya.",
        "Periksa ketersediaan metode masuk sebelum mengundang pengguna. Keamanan pribadi dikelola di akun sendiri.",
        "Konfigurasi sistem hanya dapat dibaca; panduan tidak berarti penyedia telah aktif. Perubahan aturan server memerlukan konfigurasi yang sesuai."
      ],
      "/me/security": [
        "Keamanan akun",
        "Lihat opsi keamanan dan metode masuk yang tersedia untuk akun Anda.",
        "Periksa keamanan pribadi tanpa mengubah aturan semua pengguna.",
        "Perubahan pribadi dapat memengaruhi proses masuk berikutnya. Aturan sistem ditampilkan terpisah di Autentikasi."
      ],
      "/settings/api-keys": [
        "Kunci API",
        "Lihat pengelolaan kunci antarmuka yang diizinkan.",
        "Periksa kunci yang dapat dikelola.",
        "Kunci bersifat rahasia; membuat atau mencabutnya dapat memengaruhi akses integrasi."
      ],
      "/settings/notifications": [
        "Notifikasi",
        "Lihat pengaturan notifikasi yang tersedia.",
        "Periksa opsi notifikasi CRM.",
        "Perubahan konfigurasi dapat memengaruhi pengiriman notifikasi."
      ],
      "/settings/mail": [
        "Konfigurasi email",
        "Lihat konfigurasi administratif email yang tersedia.",
        "Periksa pengaturan modul email yang terpasang.",
        "Perubahan akun, kredensial, atau penyedia dapat memengaruhi akses dan pengiriman."
      ],
      "/me/mail": [
        "Akun email pribadi",
        "Lihat akun email pribadi dan konfigurasinya.",
        "Periksa apakah akun telah terhubung.",
        "Perubahan kredensial dapat memengaruhi koneksi; pengiriman email adalah tindakan nyata."
      ],
      "/me/api-keys": [
        "Kunci API pribadi",
        "Lihat pengelolaan kunci antarmuka pribadi Anda.",
        "Periksa opsi kunci yang tersedia.",
        "Jaga kerahasiaan kunci; pencabutan dapat mengganggu integrasi."
      ],
      "/me/preferences": [
        "Preferensi",
        "Atur bahasa dan tampilan pada browser Anda.",
        "Bandingkan mode terang dan gelap serta pilihan kepadatan.",
        "Preferensi ini tidak mengubah logika bisnis atau data CRM."
      ]
    }
  },
  "ja": {
    "labels": [
      "このページのヘルプ",
      "ヘルプ",
      "操作手順",
      "使用例",
      "保存と制限"
    ],
    "topics": {
      "/settings/automation/schedules": [
        "スケジュールされたタスク",
        "タスクでスケジュールを開き、ルール、タイムゾーン、次回実行を確認します。権限があれば一時停止・再開できます。実行履歴ではスケジュール、結果、期間で絞り込み、各実行の詳細を確認できます。構成ではジョブ設定を参照します。",
        "毎日のリード確認の次回実行を確認し、実行履歴で結果を確認します。生成されたAI提案は既存のアクション画面で処理します。",
        "Cronルールと実行時設定はコードで定義され、この画面では読み取り専用です。エージェントのスイッチによりスケジュールが再調整されることがあります。任意のトリガー、条件、メールルールを作成するエディターではありません。"
      ],
      "/settings/models": [
        "AIモデルサービス",
        "利用可能なモデルサービスとその構成を確認・管理します。",
        "エージェントが評価を行うには利用可能なモデルサービスが必要です。",
        "キーやプロバイダーの変更は利用可否に影響します。モデルの使用には費用が発生する場合があります。"
      ],
      "/settings/skills": [
        "スキル",
        "新規作成はライブラリの新規ボタン、またはSKILL.mdを含むZIPのインポートを使用します。既存スキルは開いて編集し、ワークスペースにファイルをアップロードするかフォルダーへドラッグして、新しいバージョンを保存します。SKILL.mdが名前と説明を定義します。",
        "既存のリード評価スキルに参照ファイルを追加します。パッケージ全体を置き換える場合は、別のスキルを作成せず既存スキルで新しいバージョンをインポートします。関連付けは割り当てを示すもので、作業ファイルのアップロード先ではありません。",
        "グローバル関連付けは即時保存され、今後の実行に適用されます。保存・インポートごとに新バージョンが作成され、以前の版は比較、エクスポート、新バージョンとしての復元が可能です。競合時は最新版を読み込む前に下書きの変更を保持してください。"
      ],
      "/settings/usage": [
        "AI使用状況",
        "モデルサービスの使用状況を確認します。",
        "他のエージェントを有効にする前に使用状況を確認します。",
        "使用状況の表示であり、モデル設定や永続的な無料利用の保証ではありません。"
      ],
      "/settings/database-explorer": [
        "データベースエクスプローラー",
        "接続先を選び、テーブル名を検索して開きます。フィールド名、型、関連がシステムの構造を示します。",
        "企業や連絡先のテーブル構造を調べます。業務データの編集は権限に応じて企業や連絡先の画面で行います。",
        "構造を参照する画面であり、レコードやスキーマの編集はできません。"
      ],
      "/settings/file-storage": [
        "ファイルストレージ",
        "登録済みのストレージ、構成、使用状況、稼働状態を確認します。",
        "ファイルフィールドに関連するストレージと構成の完全性を確認します。",
        "ファイル管理画面やスキーマエディターではありません。ストレージ設定はコードで定義されます。ストレージチェックは実際の技術診断です。"
      ],
      "/settings/general": [
        "業務設定",
        "既定値（通貨、タイムゾーン、AI作業言語、リードプールルール）、リマインダー、通知を管理します。対応する保存ボタンを使用します。",
        "リードプールルールと停滞しきい値を確認し、リードがプールへ戻る条件を把握します。リマインダーは2番目のセクションで保存します。",
        "2つのセクションは個別に保存されます。保存した値は対応するCRM処理に適用され、リードプールルールは関連スケジュールにも影響することがあります。"
      ],
      "/settings/approval-flow": [
        "承認ルール",
        "図で承認状態と許可された遷移を確認できます。各ステップカードは遷移の実行者を示します。承認者の設定は別途利用できます。",
        "申請から決定までの遷移をたどり、対応するカードの説明を読みます。",
        "既存のフローを説明する図であり、任意のワークフローを作成するエディターではありません。承認者の変更は実際の承認処理に影響します。"
      ],
      "/settings/users": [
        "ユーザー",
        "ユーザー管理と割り当てられたロールを確認します。",
        "ユーザーに割り当てられたロールを確認します。",
        "変更はアクセス権やアカウントのセキュリティに影響する場合があります。"
      ],
      "/settings/roles": [
        "ロールと権限",
        "ロールごとのページアクセス、操作、データ範囲を確認します。",
        "企業や連絡先を閲覧できるロールか確認します。",
        "変更によりデータへのアクセス権が付与または取り消されます。"
      ],
      "/settings/authentication": [
        "認証",
        "サインイン方法、登録、パスワード、セッションのルールを確認します。利用可能なガイドには設定方法が記載されています。",
        "ユーザーを招待する前にサインイン方法が利用可能か確認します。個人のセキュリティは自分のアカウントで管理します。",
        "システム設定は読み取り専用です。ガイドがあってもプロバイダーが有効とは限りません。サーバー側ルールの変更には所定の構成が必要です。"
      ],
      "/me/security": [
        "アカウントのセキュリティ",
        "自分のアカウントで利用可能なセキュリティオプションとサインイン方法を確認します。",
        "他のユーザーのルールを変更せず個人のセキュリティを確認します。",
        "個人の変更は次回のサインインに影響する場合があります。システム全体のルールは認証画面で確認します。"
      ],
      "/settings/api-keys": [
        "APIキー",
        "許可されたインターフェースのキー管理を確認します。",
        "管理可能なキーを確認します。",
        "キーは機密情報です。作成・失効は連携サービスのアクセスに影響します。"
      ],
      "/settings/notifications": [
        "通知",
        "利用可能な通知設定を確認します。",
        "CRMで利用できる通知オプションを確認します。",
        "設定の変更は通知の配信に影響する場合があります。"
      ],
      "/settings/mail": [
        "メール設定",
        "管理者向けメール設定を確認します。",
        "インストール済みのメール機能が提供する設定を確認します。",
        "アカウント、認証情報、プロバイダーの変更はアクセスや送信に影響します。"
      ],
      "/me/mail": [
        "個人メールアカウント",
        "自分のメールアカウントと構成を確認します。",
        "アカウントが接続されているか確認します。",
        "認証情報の変更は接続に影響する場合があります。メール送信は実際の操作です。"
      ],
      "/me/api-keys": [
        "個人APIキー",
        "自分のインターフェースキーの管理を確認します。",
        "利用可能なキーの操作を確認します。",
        "キーは機密情報です。失効により連携が中断する場合があります。"
      ],
      "/me/preferences": [
        "個人設定",
        "ブラウザーの言語と外観を設定します。",
        "ライト・ダークモードと利用可能な表示密度を比較します。",
        "業務ロジックやCRMレコードは変更されません。"
      ]
    }
  },
  "ko": {
    "labels": [
      "이 페이지 도움말",
      "도움말",
      "사용 방법",
      "실제 예시",
      "저장 및 제한"
    ],
    "topics": {
      "/settings/automation/schedules": [
        "예약 작업",
        "작업에서 일정을 열어 규칙, 시간대, 다음 실행을 확인합니다. 권한이 있으면 일시 중지하거나 재개할 수 있습니다. 실행에서 일정, 결과, 기간별로 필터링하고 상세 정보를 엽니다. 구성에서는 작업 설정을 확인합니다.",
        "일일 잠재고객 검토의 다음 실행을 확인한 뒤 실행 화면에서 결과를 확인합니다. 생성된 AI 제안은 기존 작업 화면에서 처리합니다.",
        "Cron 규칙과 실행 설정은 코드에 정의되어 여기에서는 읽기 전용입니다. 에이전트 스위치가 일정을 다시 조정할 수 있습니다. 임의의 트리거, 조건 또는 이메일 규칙을 만드는 편집기가 아닙니다."
      ],
      "/settings/models": [
        "AI 모델 서비스",
        "사용 가능한 모델 서비스와 구성을 확인하고 관리합니다.",
        "에이전트가 평가하려면 사용 가능한 모델 서비스가 필요합니다.",
        "키 또는 공급자 변경은 가용성에 영향을 줍니다. 모델 사용에는 비용이 발생할 수 있습니다."
      ],
      "/settings/skills": [
        "스킬",
        "새 스킬은 라이브러리에서 새로 만들기를 선택하거나 SKILL.md를 포함한 ZIP을 가져옵니다. 기존 스킬은 열고 편집한 뒤 작업 공간에 파일을 업로드하거나 폴더에 끌어 놓고 새 버전을 저장합니다. SKILL.md는 이름과 설명을 정의합니다.",
        "기존 잠재고객 평가 스킬에 참조 파일을 추가합니다. 전체 패키지를 교체하려면 새 스킬을 만들지 말고 기존 스킬에서 새 버전 가져오기를 선택합니다. 연결은 할당을 나타내며 작업 파일 업로드 기능이 아닙니다.",
        "전역 연결은 즉시 저장되고 이후 실행에 적용됩니다. 저장 또는 가져오기마다 새 버전이 생성되며 이전 버전을 비교, 내보내기, 새 버전으로 복원할 수 있습니다. 버전 충돌 시 최신 버전을 불러오기 전에 초안 변경 사항을 보존합니다."
      ],
      "/settings/usage": [
        "AI 사용량",
        "모델 서비스 사용 현황을 확인합니다.",
        "추가 에이전트를 활성화하기 전에 사용량을 확인합니다.",
        "사용 현황이며 모델 구성이나 영구 무료 사용 보장이 아닙니다."
      ],
      "/settings/database-explorer": [
        "데이터베이스 탐색기",
        "연결을 선택하고 이름으로 테이블을 검색하여 엽니다. 필드 이름, 유형 및 관계는 시스템 구조를 나타냅니다.",
        "회사 또는 연락처 테이블 구조를 확인합니다. 업무 데이터 편집은 권한에 따라 회사 또는 연락처 화면에서 진행합니다.",
        "구조를 읽는 화면이며 레코드나 스키마를 편집하지 않습니다."
      ],
      "/settings/file-storage": [
        "파일 저장소",
        "등록된 저장소, 구성, 사용량 및 운영 상태를 확인합니다.",
        "파일 필드에 연결된 저장소와 구성의 완전성을 확인합니다.",
        "파일 관리자나 스키마 편집기가 아닙니다. 저장소 구성은 코드에서 정의됩니다. 저장소 검사는 실제 기술 진단입니다."
      ],
      "/settings/general": [
        "업무 구성",
        "기본값(통화, 시간대, AI 작업 언어, 잠재고객 풀 규칙), 알림 및 리마인더를 관리합니다. 각 영역의 저장 버튼을 사용합니다.",
        "잠재고객 풀 규칙과 정체 기준을 함께 읽어 잠재고객이 풀로 돌아가는 조건을 확인합니다. 리마인더는 두 번째 영역에서 저장합니다.",
        "두 영역은 별도로 저장됩니다. 저장값은 해당 CRM 절차에 적용되며 풀 규칙이 관련 일정에도 영향을 줄 수 있습니다."
      ],
      "/settings/approval-flow": [
        "승인 규칙",
        "다이어그램에서 기존 승인 상태와 허용된 전환을 확인합니다. 단계 카드는 각 전환의 담당자를 설명합니다. 승인자 구성은 별도로 제공됩니다.",
        "요청에서 결정까지 전환을 따라가며 관련 단계 카드의 설명을 읽습니다.",
        "기존 절차를 설명하는 다이어그램이며 자유로운 워크플로 편집기가 아닙니다. 승인자 변경은 실제 승인 절차에 영향을 줍니다."
      ],
      "/settings/users": [
        "사용자",
        "사용자 관리와 할당된 역할을 확인합니다.",
        "사용자에게 할당된 역할을 확인합니다.",
        "변경 사항은 접근 권한과 계정 보안에 영향을 줄 수 있습니다."
      ],
      "/settings/roles": [
        "역할 및 권한",
        "역할별 페이지 접근, 업무 작업 및 데이터 범위를 확인합니다.",
        "역할이 회사 또는 연락처를 볼 수 있는지 확인합니다.",
        "변경 사항은 데이터 접근 권한을 부여하거나 취소할 수 있습니다."
      ],
      "/settings/authentication": [
        "인증",
        "설치된 로그인 방법, 가입, 암호 및 세션 규칙을 확인합니다. 제공되는 안내는 해당 방법의 설정을 설명합니다.",
        "사용자를 초대하기 전에 로그인 방법이 제공되는지 확인합니다. 개인 보안은 본인 계정에서 별도로 관리합니다.",
        "시스템 구성은 읽기 전용입니다. 안내가 있다고 공급자가 활성화된 것은 아닙니다. 서버 규칙 변경에는 지정된 구성이 필요합니다."
      ],
      "/me/security": [
        "계정 보안",
        "본인 계정에 제공되는 보안 옵션과 로그인 방법을 확인합니다.",
        "다른 사용자의 규칙을 바꾸지 않고 개인 보안을 검토합니다.",
        "개인 설정 변경은 다음 로그인에 영향을 줄 수 있습니다. 시스템 전체 규칙은 인증에 별도로 표시됩니다."
      ],
      "/settings/api-keys": [
        "API 키",
        "허용된 인터페이스의 키 관리를 확인합니다.",
        "관리할 수 있는 키를 확인합니다.",
        "키는 기밀 정보입니다. 키 생성 또는 폐기는 연동 접근에 영향을 줄 수 있습니다."
      ],
      "/settings/notifications": [
        "알림",
        "사용 가능한 알림 설정을 확인합니다.",
        "CRM에서 제공하는 알림 옵션을 확인합니다.",
        "구성 변경은 알림 전달에 영향을 줄 수 있습니다."
      ],
      "/settings/mail": [
        "이메일 설정",
        "기존 관리자용 이메일 구성을 확인합니다.",
        "설치된 이메일 모듈의 설정을 확인합니다.",
        "계정, 인증 정보 또는 공급자 변경은 접근과 발송에 영향을 줄 수 있습니다."
      ],
      "/me/mail": [
        "개인 이메일 계정",
        "개인 이메일 계정과 구성을 확인합니다.",
        "계정이 연결되어 있는지 확인합니다.",
        "인증 정보 변경은 연결에 영향을 줄 수 있습니다. 이메일 발송은 실제 작업입니다."
      ],
      "/me/api-keys": [
        "개인 API 키",
        "개인 인터페이스 키 관리를 확인합니다.",
        "사용 가능한 키 옵션을 확인합니다.",
        "키를 기밀로 유지하십시오. 폐기 시 연동이 중단될 수 있습니다."
      ],
      "/me/preferences": [
        "개인 설정",
        "브라우저의 언어와 화면 표시를 설정합니다.",
        "밝은 모드, 어두운 모드 및 표시 밀도를 비교합니다.",
        "이 설정은 업무 로직이나 CRM 레코드를 변경하지 않습니다."
      ]
    }
  },
  "pt": {
    "labels": [
      "Ajuda desta página",
      "Ajuda",
      "Como usar",
      "Exemplo prático",
      "Salvamento e limites"
    ],
    "topics": {
      "/settings/automation/schedules": [
        "Tarefas agendadas",
        "Em Tarefas, abra um agendamento para consultar regra, fuso horário e próxima execução. Usuários autorizados podem pausá-lo ou retomá-lo. Em Execuções, filtre por agendamento, resultado e período e abra os detalhes. Em Configuração, consulte os ajustes da tarefa.",
        "Verifique a próxima revisão diária de leads e depois o resultado em Execuções. Trate as sugestões de IA na tela de ações existente.",
        "Regras Cron e configurações de execução são definidas no código e aqui são somente leitura. Controles de agentes podem reajustar seus agendamentos. Não é um editor de novos gatilhos, condições ou regras de e-mail."
      ],
      "/settings/models": [
        "Serviços de modelos de IA",
        "Consulte e gerencie os serviços de modelos disponíveis e suas configurações.",
        "Um agente precisa de um serviço de modelos disponível para fazer uma avaliação.",
        "Alterar chaves ou provedores pode afetar a disponibilidade. O uso de modelos pode gerar custos."
      ],
      "/settings/skills": [
        "Skills",
        "Para criar uma skill, escolha Novo na biblioteca ou importe um ZIP com SKILL.md. Para ampliar uma skill existente, abra-a, escolha Editar, envie arquivos ao espaço de trabalho ou arraste-os para uma pasta e salve uma nova versão. SKILL.md define nome e descrição.",
        "Adicione um arquivo de referência a uma skill de avaliação de leads. Para substituir o pacote completo, use Importar nova versão na mesma skill, em vez de criar outra. Vínculos mostram atribuições, não servem para enviar arquivos de trabalho.",
        "O vínculo global é salvo imediatamente e vale para execuções futuras. Cada salvamento ou importação cria uma versão; as anteriores podem ser comparadas, exportadas e restauradas como nova versão. Em conflito, preserve seu rascunho antes de carregar a versão mais recente."
      ],
      "/settings/usage": [
        "Uso de IA",
        "Consulte o resumo de uso dos serviços de modelos.",
        "Revise o consumo antes de ativar outros agentes.",
        "É um resumo de uso, não uma configuração de modelos nem garantia de gratuidade permanente."
      ],
      "/settings/database-explorer": [
        "Explorador de banco de dados",
        "Escolha uma conexão, procure uma tabela pelo nome e abra-a. Campos, tipos e relacionamentos descrevem a estrutura existente.",
        "Consulte a estrutura de empresas ou contatos; para editar dados, abra Empresas ou Contatos conforme suas permissões.",
        "Esta tela apenas lê a estrutura; não edita registros ou esquema."
      ],
      "/settings/file-storage": [
        "Armazenamento de arquivos",
        "Consulte os locais de armazenamento registrados, configuração, uso e status operacional.",
        "Verifique o armazenamento associado aos campos de arquivo e se a configuração está completa.",
        "Não é um gerenciador de arquivos nem um editor de esquema. A configuração é definida no código; verificar o armazenamento é um diagnóstico técnico real."
      ],
      "/settings/general": [
        "Configuração de negócios",
        "Gerencie padrões (moeda, fuso horário, idioma de trabalho da IA e regra do pool de leads), lembretes e notificações. Use o botão Salvar correspondente.",
        "Leia a regra do pool junto com o limite de inatividade para entender quando um lead retorna ao pool. Os lembretes são salvos na segunda seção.",
        "As duas seções são salvas separadamente. Os valores afetam os processos de CRM correspondentes; a regra do pool também pode afetar seu agendamento."
      ],
      "/settings/approval-flow": [
        "Regras de aprovação",
        "O diagrama mostra estados e transições permitidas. Os cartões explicam quem executa cada transição. A configuração de aprovadores está disponível separadamente.",
        "Acompanhe uma solicitação até a decisão e leia o cartão da etapa correspondente.",
        "O diagrama descreve o fluxo existente, não é um editor de fluxos arbitrários. Alterar aprovadores afeta aprovações reais."
      ],
      "/settings/users": [
        "Usuários",
        "Consulte o gerenciamento de usuários e as funções atribuídas.",
        "Verifique a função atribuída a um usuário.",
        "Alterações podem afetar o acesso e a segurança das contas."
      ],
      "/settings/roles": [
        "Funções e permissões",
        "Consulte acesso a páginas, operações e escopos de dados das funções.",
        "Verifique se uma função pode visualizar empresas ou contatos.",
        "Alterações podem conceder ou retirar acesso aos dados."
      ],
      "/settings/authentication": [
        "Autenticação",
        "Consulte métodos de login, registro, regras de senha e sessão. Os guias disponíveis explicam sua configuração.",
        "Verifique a disponibilidade de um método antes de convidar usuários. A segurança pessoal é gerenciada na própria conta.",
        "A configuração do sistema é somente leitura; um guia não significa que o provedor esteja ativo. Regras do servidor exigem a configuração prevista."
      ],
      "/me/security": [
        "Segurança da conta",
        "Consulte as opções de segurança e métodos de login disponíveis para sua conta.",
        "Revise sua segurança sem alterar regras dos demais usuários.",
        "Alterações pessoais podem afetar seu próximo login. As regras gerais são exibidas em Autenticação."
      ],
      "/settings/api-keys": [
        "Chaves de API",
        "Consulte o gerenciamento de chaves de interfaces autorizadas.",
        "Revise as chaves que podem ser gerenciadas.",
        "As chaves são confidenciais; criá-las ou revogá-las pode afetar o acesso de integrações."
      ],
      "/settings/notifications": [
        "Notificações",
        "Consulte as configurações de notificação disponíveis.",
        "Verifique as opções previstas para o CRM.",
        "Alterações de configuração podem afetar a entrega de notificações."
      ],
      "/settings/mail": [
        "Configuração de e-mail",
        "Consulte a configuração administrativa de e-mail existente.",
        "Verifique os ajustes oferecidos pelo módulo de e-mail instalado.",
        "Alterações de contas, credenciais ou provedores podem afetar o acesso e o envio."
      ],
      "/me/mail": [
        "Contas de e-mail pessoais",
        "Consulte suas contas de e-mail e configurações.",
        "Verifique se uma conta está conectada.",
        "Alterar credenciais pode afetar a conexão; enviar e-mail é uma ação real."
      ],
      "/me/api-keys": [
        "Chaves de API pessoais",
        "Consulte o gerenciamento das suas próprias chaves de interface.",
        "Verifique as opções disponíveis.",
        "Mantenha as chaves em sigilo; revogá-las pode interromper integrações."
      ],
      "/me/preferences": [
        "Preferências",
        "Configure idioma e aparência no navegador.",
        "Compare os modos claro e escuro e as densidades disponíveis.",
        "Essas preferências não alteram a lógica de negócios ou os registros do CRM."
      ]
    }
  },
  "ru": {
    "labels": [
      "Справка по этой странице",
      "Справка",
      "Как пользоваться",
      "Пример",
      "Сохранение и ограничения"
    ],
    "topics": {
      "/settings/automation/schedules": [
        "Запланированные задачи",
        "В разделе задач откройте расписание, чтобы проверить правило, часовой пояс и следующий запуск. При наличии прав можно приостановить или возобновить расписание. В разделе запусков фильтруйте по расписанию, результату и периоду и открывайте подробности. В конфигурации просматривайте настройки задач.",
        "Проверьте следующий ежедневный анализ лидов, затем его результат в запусках. Созданные ИИ-предложения обрабатывайте в существующем разделе действий.",
        "Правила Cron и настройки выполнения заданы в коде и доступны здесь только для чтения. Переключатели агентов могут перенастроить связанные расписания. Это не редактор произвольных триггеров, условий или правил обработки писем."
      ],
      "/settings/models": [
        "Сервисы моделей ИИ",
        "Просматривайте и управляйте доступными сервисами моделей и их конфигурацией.",
        "Для оценки агенту требуется доступный сервис моделей.",
        "Изменение ключей или провайдеров может повлиять на доступность. Использование моделей может повлечь расходы."
      ],
      "/settings/skills": [
        "Навыки",
        "Для нового навыка выберите создание в библиотеке или импортируйте ZIP с SKILL.md. Чтобы дополнить существующий навык, откройте его, выберите редактирование, загрузите файлы в рабочую область или перетащите их в папку и сохраните новую версию. SKILL.md определяет имя и описание.",
        "Добавьте справочный файл к навыку оценки лидов. Для замены всего пакета импортируйте новую версию этого же навыка, а не создавайте другой. Привязки показывают назначения, а не служат для загрузки рабочих файлов.",
        "Глобальная привязка сохраняется сразу и применяется к будущим запускам. Каждое сохранение или импорт создаёт новую версию; прежние можно сравнивать, экспортировать и восстанавливать как новую версию. При конфликте сохраните изменения черновика перед загрузкой последней версии."
      ],
      "/settings/usage": [
        "Использование ИИ",
        "Просматривайте доступную сводку использования моделей.",
        "Проверьте потребление перед включением дополнительных агентов.",
        "Это сводка использования, а не настройка моделей или гарантия бесплатной работы."
      ],
      "/settings/database-explorer": [
        "Обозреватель базы данных",
        "Выберите подключение, найдите таблицу по имени и откройте её. Имена полей, типы и связи описывают структуру системы.",
        "Посмотрите структуру таблицы компаний или контактов. Для изменения данных откройте Компании или Контакты в пределах своих прав.",
        "Здесь доступна только структура; записи и схема не редактируются."
      ],
      "/settings/file-storage": [
        "Хранилище файлов",
        "Просматривайте зарегистрированные хранилища, их конфигурацию, использование и рабочее состояние.",
        "Проверьте, какое хранилище связано с файловыми полями и полностью ли оно настроено.",
        "Это не файловый менеджер и не редактор схемы. Хранилище настраивается в коде; его проверка является реальной технической диагностикой."
      ],
      "/settings/general": [
        "Настройки бизнеса",
        "Управляйте значениями по умолчанию (валюта, часовой пояс, рабочий язык ИИ, правило пула лидов), напоминаниями и уведомлениями. Используйте соответствующую кнопку сохранения.",
        "Сопоставьте правило пула и порог неактивности, чтобы понять, когда лид возвращается в пул. Напоминания сохраняются во втором разделе.",
        "Два раздела сохраняются независимо. Значения действуют в соответствующих процессах CRM; правило пула может также влиять на расписание."
      ],
      "/settings/approval-flow": [
        "Правила согласования",
        "Диаграмма показывает существующие состояния и допустимые переходы. Карточки шагов поясняют, кто выполняет переход. Настройки согласующих доступны отдельно.",
        "Проследите переход от заявки к решению и прочитайте описание соответствующего шага.",
        "Диаграмма описывает существующий процесс, а не редактор произвольных рабочих процессов. Изменение согласующих влияет на реальные согласования."
      ],
      "/settings/users": [
        "Пользователи",
        "Просматривайте управление пользователями и назначенные роли.",
        "Проверьте, какая роль назначена пользователю.",
        "Изменения могут повлиять на доступ и безопасность учётных записей."
      ],
      "/settings/roles": [
        "Роли и разрешения",
        "Просматривайте доступ к страницам, операции и области данных существующих ролей.",
        "Проверьте, может ли роль просматривать компании или контакты.",
        "Изменения могут предоставлять или отзывать доступ к данным."
      ],
      "/settings/authentication": [
        "Аутентификация",
        "Просматривайте доступные способы входа, регистрации, правила паролей и сеансов. Имеющиеся руководства поясняют настройку способов входа.",
        "Проверьте доступность способа входа перед приглашением пользователей. Личная безопасность настраивается в своей учётной записи.",
        "Системная конфигурация доступна только для чтения; наличие руководства не означает, что провайдер активен. Правила сервера изменяются через предусмотренную конфигурацию."
      ],
      "/me/security": [
        "Безопасность учётной записи",
        "Просматривайте доступные для своей учётной записи способы входа и параметры безопасности.",
        "Проверьте личную безопасность без изменения правил для других пользователей.",
        "Личные изменения могут повлиять на следующий вход. Общесистемные правила отображаются отдельно в Аутентификации."
      ],
      "/settings/api-keys": [
        "Ключи API",
        "Просматривайте управление ключами разрешённых интерфейсов.",
        "Проверьте, какими ключами можно управлять.",
        "Ключи конфиденциальны; создание или отзыв может повлиять на доступ интеграций."
      ],
      "/settings/notifications": [
        "Уведомления",
        "Просматривайте доступные настройки уведомлений.",
        "Проверьте варианты уведомлений CRM.",
        "Изменения конфигурации могут повлиять на доставку уведомлений."
      ],
      "/settings/mail": [
        "Настройки почты",
        "Просматривайте существующую административную конфигурацию почты.",
        "Проверьте настройки установленного почтового модуля.",
        "Изменение учётных записей, данных доступа или провайдеров может повлиять на доступ и отправку."
      ],
      "/me/mail": [
        "Личные почтовые аккаунты",
        "Просматривайте свои почтовые аккаунты и их настройки.",
        "Проверьте, подключён ли аккаунт.",
        "Изменение данных доступа может повлиять на подключение; отправка письма является реальным действием."
      ],
      "/me/api-keys": [
        "Личные ключи API",
        "Просматривайте управление собственными ключами интерфейсов.",
        "Проверьте доступные операции с ключами.",
        "Храните ключи в тайне; отзыв может нарушить работу интеграций."
      ],
      "/me/preferences": [
        "Предпочтения",
        "Настройте язык и внешний вид в браузере.",
        "Сравните светлый и тёмный режимы и доступную плотность интерфейса.",
        "Эти настройки не изменяют бизнес-логику или записи CRM."
      ]
    }
  },
  "vi": {
    "labels": [
      "Trợ giúp cho trang này",
      "Trợ giúp",
      "Cách sử dụng",
      "Ví dụ thực tế",
      "Lưu và giới hạn"
    ],
    "topics": {
      "/settings/automation/schedules": [
        "Tác vụ theo lịch",
        "Trong Tác vụ, mở lịch để xem quy tắc, múi giờ và lần chạy tiếp theo; người có quyền có thể tạm dừng hoặc tiếp tục. Trong Lần chạy, lọc theo lịch, kết quả và khoảng thời gian rồi mở chi tiết. Trong Cấu hình, xem thiết lập công việc.",
        "Kiểm tra lần rà soát khách hàng tiềm năng hàng ngày tiếp theo, rồi xem kết quả trong Lần chạy. Xử lý đề xuất AI được tạo trong trang hành động hiện có.",
        "Quy tắc Cron và cấu hình thực thi được định nghĩa trong mã và chỉ đọc tại đây. Công tắc tác nhân có thể điều chỉnh lại lịch liên quan. Đây không phải trình tạo tùy ý trình kích hoạt, điều kiện hoặc quy tắc email."
      ],
      "/settings/models": [
        "Dịch vụ mô hình AI",
        "Xem và quản lý các dịch vụ mô hình hiện có và cấu hình của chúng.",
        "Tác nhân cần một dịch vụ mô hình khả dụng để thực hiện đánh giá.",
        "Thay đổi khóa hoặc nhà cung cấp có thể ảnh hưởng đến khả năng sử dụng. Việc dùng mô hình có thể phát sinh chi phí."
      ],
      "/settings/skills": [
        "Kỹ năng",
        "Để tạo kỹ năng mới, chọn Mới trong thư viện hoặc nhập ZIP chứa SKILL.md. Để bổ sung kỹ năng hiện có, mở kỹ năng, chọn Chỉnh sửa, tải tệp lên không gian làm việc hoặc kéo vào thư mục rồi lưu phiên bản mới. SKILL.md xác định tên và mô tả.",
        "Bổ sung tệp tham khảo vào kỹ năng đánh giá khách hàng tiềm năng. Nếu thay toàn bộ gói, chọn Nhập phiên bản mới trên chính kỹ năng đó, không tạo kỹ năng khác. Liên kết hiển thị phạm vi gán, không dùng để tải tệp làm việc.",
        "Liên kết toàn cục được lưu ngay và áp dụng cho các lần chạy sau. Mỗi lần lưu hoặc nhập tạo phiên bản mới; phiên bản cũ vẫn có thể so sánh, xuất và khôi phục thành phiên bản mới. Khi xung đột phiên bản, hãy giữ thay đổi bản nháp trước khi tải bản mới nhất."
      ],
      "/settings/usage": [
        "Mức sử dụng AI",
        "Xem tổng quan mức sử dụng dịch vụ mô hình.",
        "Kiểm tra mức tiêu thụ trước khi bật thêm tác nhân.",
        "Đây là tổng quan sử dụng, không phải cấu hình mô hình hoặc bảo đảm miễn phí lâu dài."
      ],
      "/settings/database-explorer": [
        "Trình khám phá cơ sở dữ liệu",
        "Chọn kết nối, tìm bảng theo tên và mở bảng. Tên trường, kiểu dữ liệu và quan hệ mô tả cấu trúc hệ thống.",
        "Xem cấu trúc bảng công ty hoặc liên hệ; chỉnh sửa dữ liệu nghiệp vụ tại Công ty hoặc Liên hệ theo quyền.",
        "Trang này chỉ đọc cấu trúc, không chỉnh sửa bản ghi hoặc lược đồ."
      ],
      "/settings/file-storage": [
        "Lưu trữ tệp",
        "Xem các vị trí lưu trữ đã đăng ký, cấu hình, mức sử dụng và trạng thái hoạt động.",
        "Kiểm tra nơi lưu trữ gắn với trường tệp và cấu hình đã đầy đủ chưa.",
        "Đây không phải trình quản lý tệp hoặc trình chỉnh sửa lược đồ. Cấu hình được xác định trong mã; kiểm tra lưu trữ là chẩn đoán kỹ thuật thực sự."
      ],
      "/settings/general": [
        "Cấu hình nghiệp vụ",
        "Quản lý mặc định (tiền tệ, múi giờ, ngôn ngữ làm việc AI, quy tắc nhóm khách hàng tiềm năng), nhắc nhở và thông báo. Dùng nút Lưu tương ứng.",
        "Đọc quy tắc nhóm cùng ngưỡng không hoạt động để hiểu khi nào khách hàng tiềm năng quay lại nhóm. Nhắc nhở được lưu ở phần thứ hai.",
        "Hai phần được lưu độc lập. Giá trị áp dụng cho quy trình CRM tương ứng; quy tắc nhóm cũng có thể ảnh hưởng đến lịch của nó."
      ],
      "/settings/approval-flow": [
        "Quy tắc phê duyệt",
        "Sơ đồ thể hiện trạng thái phê duyệt và chuyển trạng thái được phép. Thẻ bước cho biết ai thực hiện mỗi chuyển trạng thái. Cấu hình người phê duyệt được cung cấp riêng.",
        "Theo dõi yêu cầu đến quyết định trên sơ đồ và đọc thẻ bước tương ứng.",
        "Sơ đồ mô tả quy trình hiện có, không phải trình chỉnh sửa quy trình tùy ý. Thay đổi người phê duyệt ảnh hưởng đến quy trình phê duyệt thực tế."
      ],
      "/settings/users": [
        "Người dùng",
        "Xem quản lý người dùng và vai trò được gán.",
        "Kiểm tra vai trò của một người dùng.",
        "Thay đổi có thể ảnh hưởng đến quyền truy cập và bảo mật tài khoản."
      ],
      "/settings/roles": [
        "Vai trò và quyền",
        "Xem quyền truy cập trang, thao tác và phạm vi dữ liệu của các vai trò.",
        "Kiểm tra vai trò có thể xem công ty hoặc liên hệ không.",
        "Thay đổi có thể cấp hoặc thu hồi quyền truy cập dữ liệu."
      ],
      "/settings/authentication": [
        "Xác thực",
        "Xem phương thức đăng nhập, đăng ký, mật khẩu và quy tắc phiên. Hướng dẫn hiện có giải thích cách thiết lập.",
        "Kiểm tra phương thức đăng nhập trước khi mời người dùng sử dụng. Bảo mật cá nhân được quản lý trong tài khoản riêng.",
        "Cấu hình hệ thống chỉ đọc; có hướng dẫn không đồng nghĩa nhà cung cấp đã được bật. Quy tắc máy chủ cần được thay đổi qua cấu hình phù hợp."
      ],
      "/me/security": [
        "Bảo mật tài khoản",
        "Xem tùy chọn bảo mật và phương thức đăng nhập dành cho tài khoản của bạn.",
        "Kiểm tra bảo mật cá nhân mà không đổi quy tắc của mọi người dùng.",
        "Thay đổi cá nhân có thể ảnh hưởng lần đăng nhập tiếp theo. Quy tắc hệ thống được hiển thị riêng trong Xác thực."
      ],
      "/settings/api-keys": [
        "Khóa API",
        "Xem quản lý khóa cho các giao diện được phép.",
        "Kiểm tra khóa có thể quản lý.",
        "Khóa là thông tin bí mật; tạo hoặc thu hồi có thể ảnh hưởng đến truy cập của tích hợp."
      ],
      "/settings/notifications": [
        "Thông báo",
        "Xem các thiết lập thông báo hiện có.",
        "Kiểm tra tùy chọn thông báo của CRM.",
        "Thay đổi cấu hình có thể ảnh hưởng đến việc gửi thông báo."
      ],
      "/settings/mail": [
        "Cấu hình email",
        "Xem cấu hình quản trị email hiện có.",
        "Kiểm tra thiết lập của mô-đun email đã cài đặt.",
        "Thay đổi tài khoản, thông tin đăng nhập hoặc nhà cung cấp có thể ảnh hưởng đến truy cập và gửi thư."
      ],
      "/me/mail": [
        "Tài khoản email cá nhân",
        "Xem các tài khoản email cá nhân và cấu hình.",
        "Kiểm tra tài khoản đã kết nối chưa.",
        "Thay đổi thông tin đăng nhập có thể ảnh hưởng kết nối; gửi email là thao tác thực tế."
      ],
      "/me/api-keys": [
        "Khóa API cá nhân",
        "Xem quản lý khóa giao diện của riêng bạn.",
        "Kiểm tra các tùy chọn khóa hiện có.",
        "Giữ khóa bí mật; thu hồi có thể làm gián đoạn tích hợp."
      ],
      "/me/preferences": [
        "Tùy chọn cá nhân",
        "Thiết lập ngôn ngữ và giao diện trong trình duyệt.",
        "So sánh chế độ sáng, tối và mật độ hiển thị.",
        "Các tùy chọn này không thay đổi logic nghiệp vụ hoặc bản ghi CRM."
      ]
    }
  },
  "zh-cn": {
    "labels": [
      "此页面帮助",
      "帮助",
      "操作步骤",
      "实际示例",
      "保存与限制"
    ],
    "topics": {
      "/settings/automation/schedules": [
        "计划任务",
        "在任务中打开计划，查看规则、时区和下次执行时间；有权限的用户可暂停或恢复。在执行记录中按计划、结果和时间范围筛选，并打开详情。在配置中查看任务设置。",
        "先检查每日线索评估的下次执行时间，再在执行记录中查看结果。生成的AI建议在现有操作页面处理。",
        "Cron规则和运行配置由代码定义，此处只读。智能体开关可能重新调整关联计划。本页不是任意新建触发器、条件或邮件规则的编辑器。"
      ],
      "/settings/models": [
        "AI模型服务",
        "查看和管理可用模型服务及其配置。",
        "智能体需要可用的模型服务才能完成评估。",
        "更改密钥或服务提供商可能影响可用性。使用模型可能产生费用。"
      ],
      "/settings/skills": [
        "技能",
        "新建技能：在库中选择新建，或导入包含SKILL.md的ZIP。扩展已有技能：打开并选择编辑，在工作区上传文件或将文件拖入文件夹，然后保存新版本。SKILL.md定义名称和描述。",
        "为已有线索评估技能添加参考文件。如需替换完整包，在该技能上选择导入新版本，而不是另建技能。关联显示分配范围，不是工作文件上传入口。",
        "全局关联立即保存，并应用于后续执行。每次保存或导入均创建新版本；旧版本仍可比较、导出和恢复为新版本。发生版本冲突时，应先保留草稿修改再加载最新版。"
      ],
      "/settings/usage": [
        "AI用量",
        "查看模型服务的用量概览。",
        "启用更多智能体之前查看模型用量。",
        "这是用量概览，不是模型配置，也不保证永久免费。"
      ],
      "/settings/database-explorer": [
        "数据库浏览器",
        "选择连接，按名称搜索并打开表。字段名称、类型和关系描述现有系统结构。",
        "查看企业或联系人表结构；如需编辑业务数据，请根据权限在企业或联系人页面操作。",
        "此页面只读取结构，不编辑记录或数据库架构。"
      ],
      "/settings/file-storage": [
        "文件存储",
        "查看已注册的存储位置、配置、用量及运行状态。",
        "确认文件字段关联的存储位置及其配置是否完整。",
        "此页面不是文件管理器或数据库架构编辑器。存储配置在代码中定义；存储检查是真实的技术诊断。"
      ],
      "/settings/general": [
        "业务配置",
        "管理默认值（币种、时区、AI工作语言、线索池规则）、提醒和通知。通过对应的保存按钮提交。",
        "结合线索池规则和停滞阈值，了解线索何时返回线索池。提醒设置在第二区域保存。",
        "两个区域独立保存。保存值应用于相应CRM流程；线索池规则还可能影响其计划任务。"
      ],
      "/settings/approval-flow": [
        "审批规则",
        "流程图显示现有审批状态及允许的转换。步骤卡片说明每次转换由谁执行。审批人员配置可单独访问。",
        "在流程图中从申请追踪到决定，并阅读对应步骤卡片。",
        "流程图说明现有流程，不是任意工作流编辑器。更改审批人员会影响实际审批流程。"
      ],
      "/settings/users": [
        "用户",
        "查看用户管理和已分配角色。",
        "查看某位用户被分配的角色。",
        "更改可能影响访问权限和账户安全。"
      ],
      "/settings/roles": [
        "角色与权限",
        "查看现有角色的页面访问、业务操作和数据范围。",
        "确认某个角色是否可以查看企业或联系人。",
        "更改可能授予或撤销数据访问权限。"
      ],
      "/settings/authentication": [
        "身份认证",
        "查看已安装的登录方式、注册、密码和会话规则。提供的指南说明相应配置方法。",
        "邀请用户使用某种登录方式前，先确认该方式是否可用。个人登录安全在自己的账户中单独管理。",
        "系统认证配置只读；提供指南不代表服务商已经启用。服务器规则需要通过规定的配置方式更改。"
      ],
      "/me/security": [
        "账户安全",
        "查看自己账户可用的安全选项和登录方式。",
        "在不更改所有用户规则的情况下检查个人安全设置。",
        "个人登录设置可能影响下次登录。系统规则在身份认证中单独显示。"
      ],
      "/settings/api-keys": [
        "API密钥",
        "查看授权接口的密钥管理。",
        "检查哪些密钥可以管理。",
        "密钥属于机密信息；创建或撤销密钥可能影响集成访问。"
      ],
      "/settings/notifications": [
        "通知",
        "查看现有通知设置。",
        "检查CRM提供的通知选项。",
        "更改配置可能影响通知送达。"
      ],
      "/settings/mail": [
        "邮件设置",
        "查看现有的邮件管理配置。",
        "检查已安装邮件模块提供的设置。",
        "更改账户、凭据或服务商可能影响访问和发送。"
      ],
      "/me/mail": [
        "个人邮件账户",
        "查看个人邮件账户及其配置。",
        "确认某个账户是否已连接。",
        "更改凭据可能影响连接；邮件发送是真实操作。"
      ],
      "/me/api-keys": [
        "个人API密钥",
        "查看个人接口密钥的管理。",
        "检查可用的密钥操作。",
        "请保护密钥；撤销密钥可能中断集成。"
      ],
      "/me/preferences": [
        "个人偏好",
        "在浏览器中设置语言和外观。",
        "比较浅色、深色模式及现有显示密度。",
        "这些偏好不会改变业务逻辑或CRM记录。"
      ]
    }
  },
  "zh-tw": {
    "labels": [
      "此頁面說明",
      "說明",
      "操作步驟",
      "實際範例",
      "儲存與限制"
    ],
    "topics": {
      "/settings/automation/schedules": [
        "排程任務",
        "在任務中開啟排程，查看規則、時區及下次執行時間；有權限的使用者可暫停或繼續。在執行記錄中依排程、結果和時間範圍篩選並開啟詳細資訊。在設定中查看工作設定。",
        "先確認每日潛在客戶評估的下次執行時間，再於執行記錄中查看結果。產生的AI建議可在現有動作頁面處理。",
        "Cron規則與執行設定由程式碼定義，此處唯讀。代理程式開關可能重新調整相關排程。本頁不是任意建立觸發器、條件或電子郵件規則的編輯器。"
      ],
      "/settings/models": [
        "AI模型服務",
        "查看及管理可用的模型服務與設定。",
        "代理程式需要可用的模型服務才能進行評估。",
        "變更金鑰或服務供應商可能影響可用性。使用模型可能產生費用。"
      ],
      "/settings/skills": [
        "技能",
        "建立新技能：在技能庫中選擇新增，或匯入包含SKILL.md的ZIP。擴充既有技能：開啟並選擇編輯，在工作區上傳檔案或將檔案拖曳至資料夾，然後儲存新版本。SKILL.md定義名稱與描述。",
        "為既有潛在客戶評估技能新增參考檔案。若要替換完整套件，請在同一技能匯入新版本，而非另建技能。關聯顯示指派範圍，並非工作檔案上傳入口。",
        "全域關聯立即儲存並適用於後續執行。每次儲存或匯入均建立新版本；舊版本仍可比較、匯出及還原為新版本。發生版本衝突時，請先保留草稿變更再載入最新版。"
      ],
      "/settings/usage": [
        "AI用量",
        "查看模型服務的使用量概覽。",
        "啟用更多代理程式之前查看模型用量。",
        "這是用量概覽，而非模型設定，也不保證永久免費。"
      ],
      "/settings/database-explorer": [
        "資料庫瀏覽器",
        "選擇連線，依名稱搜尋並開啟資料表。欄位名稱、類型與關係描述系統結構。",
        "查看公司或聯絡人資料表的結構；若要編輯業務資料，請依權限開啟公司或聯絡人頁面。",
        "此頁面僅讀取結構，不編輯記錄或資料庫結構描述。"
      ],
      "/settings/file-storage": [
        "檔案儲存",
        "查看已註冊的儲存位置、設定、用量及運作狀態。",
        "確認檔案欄位關聯的儲存位置及設定是否完整。",
        "此頁面不是檔案管理員或結構描述編輯器。儲存設定於程式碼中定義；儲存檢查是真實的技術診斷。"
      ],
      "/settings/general": [
        "業務設定",
        "管理預設值（幣別、時區、AI工作語言、潛在客戶池規則）、提醒與通知。使用對應的儲存按鈕。",
        "搭配潛在客戶池規則與停滯門檻，了解潛在客戶何時返回池中。提醒設定在第二區域儲存。",
        "兩個區域各自儲存。儲存值適用於對應的CRM流程；潛在客戶池規則也可能影響相關排程。"
      ],
      "/settings/approval-flow": [
        "核准規則",
        "流程圖顯示現有核准狀態及允許的轉換。步驟卡片說明由誰執行各個轉換。核准人員設定可另外存取。",
        "在流程圖中從申請追蹤至決策，並閱讀對應步驟卡片。",
        "流程圖說明既有流程，並非任意工作流程編輯器。變更核准人員會影響實際核准流程。"
      ],
      "/settings/users": [
        "使用者",
        "查看使用者管理及已指派角色。",
        "確認某位使用者被指派的角色。",
        "變更可能影響存取權限及帳戶安全。"
      ],
      "/settings/roles": [
        "角色與權限",
        "查看現有角色的頁面存取、業務操作及資料範圍。",
        "確認某個角色能否查看公司或聯絡人。",
        "變更可能授予或撤銷資料存取權限。"
      ],
      "/settings/authentication": [
        "身分驗證",
        "查看已安裝的登入方式、註冊、密碼與工作階段規則。提供的指南說明設定方法。",
        "邀請使用者使用某種登入方式前，先確認其可用性。個人登入安全在自己的帳戶中管理。",
        "系統驗證設定為唯讀；提供指南不代表服務供應商已啟用。伺服器規則需透過指定的設定方式變更。"
      ],
      "/me/security": [
        "帳戶安全",
        "查看自己帳戶提供的安全選項及登入方式。",
        "不變更所有使用者規則即可檢查個人安全。",
        "個人登入設定可能影響下次登入。系統規則在身分驗證中另外顯示。"
      ],
      "/settings/api-keys": [
        "API金鑰",
        "查看授權介面的金鑰管理。",
        "確認可管理哪些金鑰。",
        "金鑰是機密資訊；建立或撤銷可能影響整合服務的存取。"
      ],
      "/settings/notifications": [
        "通知",
        "查看現有的通知設定。",
        "確認CRM提供的通知選項。",
        "變更設定可能影響通知傳送。"
      ],
      "/settings/mail": [
        "電子郵件設定",
        "查看現有的郵件管理設定。",
        "確認已安裝的郵件模組提供哪些設定。",
        "變更帳戶、認證資料或供應商可能影響存取與傳送。"
      ],
      "/me/mail": [
        "個人電子郵件帳戶",
        "查看個人電子郵件帳戶與設定。",
        "確認帳戶是否已連線。",
        "變更認證資料可能影響連線；寄送郵件是真實操作。"
      ],
      "/me/api-keys": [
        "個人API金鑰",
        "查看自己的介面金鑰管理。",
        "確認可用的金鑰操作。",
        "請妥善保護金鑰；撤銷可能中斷整合。"
      ],
      "/me/preferences": [
        "個人偏好",
        "在瀏覽器中設定語言和外觀。",
        "比較淺色、深色模式及現有顯示密度。",
        "這些偏好不會改變業務邏輯或CRM記錄。"
      ]
    }
  }
};
