export type Language = 'en' | 'hi';

export interface Translations {
  portalName: string;
  portalSubtitle: string;
  footerText: string;
  login: {
    heading: string;
    subheading: string;
    identifierLabel: string;
    identifierPlaceholder: string;
    passwordLabel: string;
    passwordPlaceholder: string;
    submitButton: string;
    submittingButton: string;
    supabaseMissingTitle: string;
    supabaseMissingDesc: string;
    invalidCredentials: string;
    unexpectedError: string;
    emptyFieldsError: string;
    emblemAlt: string;
  };
  header: {
    languageToggle: string;
    logout: string;
    loggingOut: string;
    openMenu: string;
    collapseSidebar: string;
    expandSidebar: string;
  };
  roles: {
    SUPER_ADMIN: string;
    AUTHORITY: string;
    MUNSHI: string;
    APPLICANT: string;
  };
  nav: {
    dashboard: string;
    tvBoard: string;
    forceStrength: string;
    masterLeaves: string;
    transferRequests: string;
    notices: string;
    auditLogs: string;
    hobRegister: string;
    units: string;
    seats: string;
    routing: string;
    rules: string;
    users: string;
    pendingApprovals: string;
    actionHistory: string;
    unitLeaveStatus: string;
    unitForce: string;
    gdDesk: string;
    activeLeaves: string;
    applyLeave: string;
    myLeaveHistory: string;
    myProfile: string;
    authorityDeskSection: string;
    personalLeaveSection: string;
  };
  placeholders: {
    step1Badge: string;
    emptyStateTitle: string;
    emptyStateDesc: string;
    profileMissingTitle: string;
    profileMissingDesc: string;
    accessDeniedTitle: string;
    accessDeniedDesc: string;
    returnHome: string;
  };
}

export const translations: Record<Language, Translations> = {
  en: {
    portalName: 'Smart Police',
    portalSubtitle: 'Ayodhya Police · Leave Management Portal',
    footerText: '© Smart Police · Ayodhya Police | Design & Developed by Smart Cell Ayodhya',
    login: {
      heading: 'Smart Police — Ayodhya Police Leave Portal',
      subheading: 'Sign in with Seat Code, CUG Number, PNO, Office Code, or Email',
      identifierLabel: 'Seat Code / CUG / PNO / Office Code / Email',
      identifierPlaceholder: 'e.g. CO_CITY, ASP_CITY, 9454401393, 182045678',
      passwordLabel: 'Password',
      passwordPlaceholder: 'Enter your password',
      submitButton: 'Sign In',
      submittingButton: 'Signing in...',
      supabaseMissingTitle: 'Supabase Configuration Required',
      supabaseMissingDesc:
        'Configure NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local to enable authentication.',
      invalidCredentials:
        'Invalid Seat Code / CUG / PNO / Office Code / Email or password. Please verify your credentials.',
      unexpectedError: 'Unable to complete sign-in. Please try again.',
      emptyFieldsError: 'Please enter both Login ID and password.',
      emblemAlt: 'Smart Police — Ayodhya Police Official Emblem',
    },
    header: {
      languageToggle: 'हिन्दी',
      logout: 'Logout',
      loggingOut: 'Signing out...',
      openMenu: 'Open navigation menu',
      collapseSidebar: 'Collapse sidebar',
      expandSidebar: 'Expand sidebar',
    },
    roles: {
      SUPER_ADMIN: 'Super Admin',
      AUTHORITY: 'Authority',
      MUNSHI: 'Munshi',
      APPLICANT: 'Applicant',
    },
    nav: {
      dashboard: 'Dashboard',
      tvBoard: 'Live TV Command Board',
      forceStrength: 'Force & Duty Strength',
      masterLeaves: 'Master Leave Tracker',
      transferRequests: 'Transfer & Force Requests',
      notices: 'HQ Notices & Orders',
      auditLogs: 'Security Audit Logs',
      hobRegister: 'HOB / EL Register',
      units: 'Units & Thanas',
      seats: 'Authority Seats',
      routing: 'Routing Matrix',
      rules: 'Leave Rules',
      users: 'User Management',
      pendingApprovals: 'Pending Approvals',
      actionHistory: 'Action History',
      unitLeaveStatus: 'Unit Leave Status',
      unitForce: 'My Unit Force',
      gdDesk: 'GD Departure / Return Desk',
      activeLeaves: 'Active Leaves',
      applyLeave: 'Apply for Leave',
      myLeaveHistory: 'My Leave History',
      myProfile: 'My Profile & Leave Quota',
      authorityDeskSection: 'Authority Desk',
      personalLeaveSection: 'My Personal Leave',
    },
    placeholders: {
      step1Badge: 'Module Ready',
      emptyStateTitle: 'Module Scheduled for Next Phase',
      emptyStateDesc:
        'This workspace route is initialized and protected by role-based access control. Interactive workflows and data views will be added in upcoming steps.',
      profileMissingTitle: 'Account Profile Not Configured',
      profileMissingDesc:
        'Your authentication session is active, but no active personnel profile was found. Please contact the Super Admin (Smart Cell Ayodhya).',
      accessDeniedTitle: 'Access Restricted',
      accessDeniedDesc:
        'Your current role does not have permission to view this section.',
      returnHome: 'Go to Assigned Workspace',
    },
  },
  hi: {
    portalName: 'Smart Police',
    portalSubtitle: 'अयोध्या पुलिस · अवकाश प्रबंधन पोर्टल',
    footerText: '© Smart Police · अयोध्या पुलिस | स्मार्ट सेल अयोध्या द्वारा डिज़ाइन एवं विकसित',
    login: {
      heading: 'Smart Police — अयोध्या पुलिस अवकाश पोर्टल',
      subheading: 'अपने सीट कोड, CUG नंबर, पीएनओ, कार्यालय कोड या ईमेल से लॉग इन करें',
      identifierLabel: 'सीट कोड / CUG / पीएनओ / कार्यालय कोड / ईमेल',
      identifierPlaceholder: 'उदा. CO_CITY, ASP_CITY, 9454401393, 182045678',
      passwordLabel: 'पासवर्ड',
      passwordPlaceholder: 'अपना पासवर्ड दर्ज करें',
      submitButton: 'लॉग इन करें',
      submittingButton: 'लॉग इन हो रहा है...',
      supabaseMissingTitle: 'Supabase कॉन्फ़िगरेशन आवश्यक है',
      supabaseMissingDesc:
        'प्रमाणीकरण सक्षम करने के लिए .env.local में NEXT_PUBLIC_SUPABASE_URL और NEXT_PUBLIC_SUPABASE_ANON_KEY सेट करें।',
      invalidCredentials: 'अमान्य लॉगिन आईडी या पासवर्ड। कृपया अपना विवरण जांचें।',
      unexpectedError: 'लॉग इन पूरा करने में असमर्थ। कृपया पुनः प्रयास करें।',
      emptyFieldsError: 'कृपया लॉगिन आईडी और पासवर्ड दोनों दर्ज करें।',
      emblemAlt: 'Smart Police — उत्तर प्रदेश पुलिस / अयोध्या पुलिस प्रतीक चिह्न',
    },
    header: {
      languageToggle: 'EN',
      logout: 'लॉग आउट',
      loggingOut: 'लॉग आउट हो रहा है...',
      openMenu: 'नेविगेशन मेनू खोलें',
      collapseSidebar: 'साइडबार छोटा करें',
      expandSidebar: 'साइडबार बड़ा करें',
    },
    roles: {
      SUPER_ADMIN: 'सुपर एडमिन',
      AUTHORITY: 'अधिकारी',
      MUNSHI: 'मुंशी',
      APPLICANT: 'आवेदक',
    },
    nav: {
      dashboard: 'डैशबोर्ड',
      tvBoard: 'लाइव टीवी कमांड बोर्ड',
      forceStrength: 'बल एवं ड्यूटी स्थिति',
      masterLeaves: 'मास्टर अवकाश ट्रैकर',
      transferRequests: 'स्थानान्तरण एवं फोर्स अनुरोध',
      notices: 'मुख्यालय आदेश एवं सूचनाएं',
      auditLogs: 'सुरक्षा ऑडिट लॉग',
      hobRegister: 'एचओबी / ईएल रजिस्टर',
      units: 'इकाइयाँ एवं थाने',
      seats: 'अधिकारी पद (सीटें)',
      routing: 'रूटिंग मैट्रिक्स',
      rules: 'अवकाश नियम',
      users: 'उपयोगकर्ता प्रबंधन',
      pendingApprovals: 'लंबित स्वीकृतियाँ',
      actionHistory: 'कार्यवाही इतिहास',
      unitLeaveStatus: 'इकाई अवकाश स्थिति',
      unitForce: 'मेरी यूनिट की फोर्स',
      gdDesk: 'जीडी रवानगी / आमद डेस्क',
      activeLeaves: 'सक्रिय अवकाश',
      applyLeave: 'अवकाश हेतु आवेदन',
      myLeaveHistory: 'मेरा अवकाश इतिहास',
      myProfile: 'मेरी प्रोफ़ाइल व कोटा',
      authorityDeskSection: 'अधिकारी डेस्क',
      personalLeaveSection: 'मेरा व्यक्तिगत अवकाश',
    },
    placeholders: {
      step1Badge: 'मॉड्यूल तैयार',
      emptyStateTitle: 'आगामी चरण के लिए निर्धारित मॉड्यूल',
      emptyStateDesc:
        'यह मार्ग भूमिका-आधारित एक्सेस नियंत्रण द्वारा सुरक्षित है। इंटरैक्टिव कार्यप्रवाह अगले चरणों में जोड़े जाएंगे।',
      profileMissingTitle: 'कार्मिक प्रोफ़ाइल कॉन्फ़िगर नहीं है',
      profileMissingDesc:
        'आपका लॉग इन सत्र सक्रिय है, लेकिन कोई सक्रिय कार्मिक प्रोफ़ाइल नहीं मिली। कृपया सुपर एडमिन (स्मार्ट सेल अयोध्या) से संपर्क करें।',
      accessDeniedTitle: 'प्रवेश प्रतिबंधित',
      accessDeniedDesc: 'आपकी वर्तमान भूमिका को यह अनुभाग देखने की अनुमति नहीं है।',
      returnHome: 'अपने कार्यक्षेत्र पर जाएं',
    },
  },
};
