export type Language = 'en' | 'hi';

export interface Translations {
  portalName: string;
  portalSubtitle: string;
  footerText: string;
  login: {
    heading: string;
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
    portalSubtitle: 'Ayodhya Police Portal',
    footerText: '© Smart Police · Ayodhya Police | Design & Developed by Smart Cell Ayodhya',
    login: {
      heading: 'Smart Police · Leave Portal',
      identifierLabel: 'PNO / CUG / Seat Code / Email',
      identifierPlaceholder: 'e.g. 182045678, 9454401393, CO_CITY',
      passwordLabel: 'Password',
      passwordPlaceholder: '',
      submitButton: 'Sign In',
      submittingButton: 'Signing in...',
      supabaseMissingTitle: 'Supabase Configuration Required',
      supabaseMissingDesc:
        'Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local.',
      invalidCredentials: 'Invalid Login ID or password.',
      unexpectedError: 'Sign-in failed. Please try again.',
      emptyFieldsError: 'Enter Login ID and password.',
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
      transferRequests: 'Transfer & Requests',
      notices: 'HQ Notices',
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
      gdDesk: 'GD Desk',
      activeLeaves: 'Active Leaves',
      applyLeave: 'Apply Leave',
      myLeaveHistory: 'My Leave History',
      myProfile: 'Profile & Quota',
      authorityDeskSection: 'Authority Desk',
      personalLeaveSection: 'Personal Leave',
    },
    placeholders: {
      step1Badge: 'Module Ready',
      emptyStateTitle: 'Coming Soon',
      emptyStateDesc: 'This section will be available soon.',
      profileMissingTitle: 'Account Profile Not Configured',
      profileMissingDesc: 'No active profile found. Contact Smart Cell Ayodhya.',
      accessDeniedTitle: 'Access Restricted',
      accessDeniedDesc: 'You do not have access to this page.',
      returnHome: 'Go to Workspace',
    },
  },
  hi: {
    portalName: 'Smart Police',
    portalSubtitle: 'अयोध्या पुलिस पोर्टल',
    footerText: '© Smart Police · अयोध्या पुलिस | स्मार्ट सेल अयोध्या द्वारा डिज़ाइन एवं विकसित',
    login: {
      heading: 'Smart Police · अवकाश पोर्टल',
      identifierLabel: 'पीएनओ / CUG / सीट कोड / ईमेल',
      identifierPlaceholder: 'उदा. 182045678, 9454401393, CO_CITY',
      passwordLabel: 'पासवर्ड',
      passwordPlaceholder: '',
      submitButton: 'लॉग इन करें',
      submittingButton: 'लॉग इन हो रहा है...',
      supabaseMissingTitle: 'Supabase कॉन्फ़िगरेशन आवश्यक है',
      supabaseMissingDesc:
        '.env.local में NEXT_PUBLIC_SUPABASE_URL और NEXT_PUBLIC_SUPABASE_ANON_KEY सेट करें।',
      invalidCredentials: 'अमान्य लॉगिन आईडी या पासवर्ड।',
      unexpectedError: 'लॉग इन विफल। कृपया पुनः प्रयास करें।',
      emptyFieldsError: 'लॉगिन आईडी और पासवर्ड दर्ज करें।',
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
      transferRequests: 'स्थानान्तरण व अनुरोध',
      notices: 'मुख्यालय आदेश',
      auditLogs: 'सुरक्षा ऑडिट लॉग',
      hobRegister: 'एचओबी / ईएल रजिस्टर',
      units: 'इकाइयाँ एवं थाने',
      seats: 'अधिकारी सीटें',
      routing: 'रूटिंग मैट्रिक्स',
      rules: 'अवकाश नियम',
      users: 'उपयोगकर्ता प्रबंधन',
      pendingApprovals: 'लंबित स्वीकृतियाँ',
      actionHistory: 'कार्यवाही इतिहास',
      unitLeaveStatus: 'इकाई अवकाश स्थिति',
      unitForce: 'मेरी यूनिट की फोर्स',
      gdDesk: 'जीडी डेस्क',
      activeLeaves: 'सक्रिय अवकाश',
      applyLeave: 'अवकाश आवेदन',
      myLeaveHistory: 'मेरा अवकाश इतिहास',
      myProfile: 'प्रोफ़ाइल व कोटा',
      authorityDeskSection: 'अधिकारी डेस्क',
      personalLeaveSection: 'व्यक्तिगत अवकाश',
    },
    placeholders: {
      step1Badge: 'मॉड्यूल तैयार',
      emptyStateTitle: 'शीघ्र उपलब्ध',
      emptyStateDesc: 'यह अनुभाग शीघ्र उपलब्ध होगा।',
      profileMissingTitle: 'कार्मिक प्रोफ़ाइल कॉन्फ़िगर नहीं है',
      profileMissingDesc: 'सक्रिय प्रोफ़ाइल नहीं मिली। स्मार्ट सेल अयोध्या से संपर्क करें।',
      accessDeniedTitle: 'प्रवेश प्रतिबंधित',
      accessDeniedDesc: 'आपको इस पृष्ठ को देखने की अनुमति नहीं है।',
      returnHome: 'कार्यक्षेत्र पर जाएं',
    },
  },
};
