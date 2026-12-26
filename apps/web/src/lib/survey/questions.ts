/**
 * The Almora district survey 2027 (api-contract §11). Pure data, safe to import in the browser.
 *
 * Answers are stored as the short codes below, never as text. Do not reword, remove or reuse a code once the survey
 * has opened: change SURVEY_VERSION and start a new set instead, or old answers would count for a different question.
 */
export const SURVEY_SLUG = 'almora'
export const SURVEY_VERSION = 1
export const SURVEY_PATH = '/survey/almora'

export interface SurveyOption {
  id: string
  label: string
  /** Party options are shown in a new random order on every visit; the others keep their place after them. */
  shuffle?: true
}

export interface SurveyQuestion {
  id: string
  /** 1 = area, 2 = opinion, 3 = voting, 4 = about the reader. */
  step: 1 | 2 | 3 | 4
  label: string
  required?: true
  options: readonly SurveyOption[]
}

const SATISFACTION: readonly SurveyOption[] = [
  { id: 'very_satisfied', label: 'पूरी तरह संतुष्ट' },
  { id: 'satisfied', label: 'कुछ हद तक संतुष्ट' },
  { id: 'neutral', label: 'न संतुष्ट, न असंतुष्ट' },
  { id: 'dissatisfied', label: 'कुछ हद तक असंतुष्ट' },
  { id: 'very_dissatisfied', label: 'पूरी तरह असंतुष्ट' },
  { id: 'no_opinion', label: 'राय नहीं है' },
]

export const SURVEY_QUESTIONS: readonly SurveyQuestion[] = [
  {
    id: 'area',
    step: 1,
    required: true,
    label: 'आपका नाम किस विधानसभा क्षेत्र की मतदाता सूची में है?',
    options: [
      { id: 'dwarahat', label: 'द्वाराहाट' },
      { id: 'salt', label: 'सल्ट' },
      { id: 'ranikhet', label: 'रानीखेत' },
      { id: 'someshwar', label: 'सोमेश्वर' },
      { id: 'almora', label: 'अल्मोड़ा' },
      { id: 'jageshwar', label: 'जागेश्वर' },
    ],
  },
  {
    id: 'party',
    step: 2,
    label: 'यदि आज आपके क्षेत्र में विधानसभा चुनाव हों, तो आप किसे वोट देना चाहेंगे?',
    options: [
      { id: 'aap', label: 'आम आदमी पार्टी (AAP)', shuffle: true },
      { id: 'ukd', label: 'उत्तराखंड क्रांति दल (UKD)', shuffle: true },
      { id: 'bsp', label: 'बहुजन समाज पार्टी (BSP)', shuffle: true },
      { id: 'bjp', label: 'भारतीय जनता पार्टी (BJP)', shuffle: true },
      { id: 'inc', label: 'भारतीय राष्ट्रीय कांग्रेस (INC)', shuffle: true },
      { id: 'other_party', label: 'अन्य दल' },
      { id: 'independent', label: 'निर्दलीय प्रत्याशी' },
      { id: 'nota', label: 'इनमें से कोई नहीं (NOTA)' },
      { id: 'undecided', label: 'अभी तय नहीं किया' },
      { id: 'will_not_vote', label: 'मतदान नहीं करना चाहूँगा/चाहूँगी' },
      { id: 'no_answer', label: 'बताना नहीं चाहते' },
    ],
  },
  {
    id: 'issue',
    step: 2,
    label: 'आपके निर्णय पर सबसे अधिक असर किस मुद्दे का होगा?',
    options: [
      { id: 'jobs', label: 'रोजगार' },
      { id: 'migration', label: 'पलायन' },
      { id: 'education', label: 'शिक्षा' },
      { id: 'health', label: 'स्वास्थ्य सेवाएँ' },
      { id: 'roads', label: 'सड़क और परिवहन' },
      { id: 'water', label: 'पेयजल' },
      { id: 'prices', label: 'महंगाई' },
      { id: 'corruption', label: 'भ्रष्टाचार' },
      { id: 'land_law', label: 'भू-कानून' },
      { id: 'wild_animals', label: 'जंगली जानवरों से नुकसान' },
      { id: 'women_safety', label: 'महिला सुरक्षा' },
      { id: 'other', label: 'अन्य' },
      { id: 'undecided', label: 'तय नहीं' },
    ],
  },
  { id: 'government', step: 2, label: 'उत्तराखंड सरकार के कामकाज से आप कितने संतुष्ट हैं?', options: SATISFACTION },
  { id: 'mla', step: 2, label: 'अपने वर्तमान विधायक के कामकाज से आप कितने संतुष्ट हैं?', options: SATISFACTION },
  {
    id: 'priority',
    step: 2,
    label: 'वोट तय करते समय किस बात को सबसे अधिक महत्व देते हैं?',
    options: [
      { id: 'party', label: 'दल' },
      { id: 'candidate', label: 'स्थानीय प्रत्याशी' },
      { id: 'cm_face', label: 'मुख्यमंत्री पद का चेहरा' },
      { id: 'past_work', label: 'पिछले काम' },
      { id: 'manifesto', label: 'घोषणापत्र' },
      { id: 'other', label: 'अन्य' },
      { id: 'undecided', label: 'तय नहीं' },
    ],
  },
  {
    id: 'turnout',
    step: 3,
    label: 'विधानसभा चुनाव 2027 में आपके मतदान करने की कितनी संभावना है?',
    options: [
      { id: 'certain', label: 'निश्चित रूप से मतदान करूँगा/करूँगी' },
      { id: 'probable', label: 'संभवतः करूँगा/करूँगी' },
      { id: 'undecided', label: 'अभी तय नहीं' },
      { id: 'improbable', label: 'संभवतः नहीं' },
      { id: 'no', label: 'बिल्कुल नहीं' },
    ],
  },
  {
    id: 'barrier',
    step: 3,
    label: 'मतदान करने में आपके लिए सबसे बड़ी बाधा क्या हो सकती है?',
    options: [
      { id: 'none', label: 'कोई बाधा नहीं' },
      { id: 'away', label: 'काम या पढ़ाई के लिए बाहर रहना' },
      { id: 'travel_cost', label: 'यात्रा खर्च' },
      { id: 'no_leave', label: 'छुट्टी न मिलना' },
      { id: 'reach_booth', label: 'केंद्र तक पहुँचना' },
      { id: 'health', label: 'स्वास्थ्य' },
      { id: 'no_good_choice', label: 'उपलब्ध राजनीतिक विकल्पों से असंतुष्टि' },
      { id: 'voter_list', label: 'मतदाता सूची की समस्या' },
      { id: 'other', label: 'अन्य' },
      { id: 'unknown', label: 'पता नहीं' },
    ],
  },
  {
    id: 'residence',
    step: 3,
    label: 'अभी आप मुख्य रूप से कहाँ रहते हैं?',
    options: [
      { id: 'own_area', label: 'अपने विधानसभा क्षेत्र में' },
      { id: 'uttarakhand', label: 'उत्तराखंड में किसी दूसरे विधानसभा क्षेत्र में' },
      { id: 'india', label: 'भारत में उत्तराखंड से बाहर' },
      { id: 'abroad', label: 'विदेश में' },
      { id: 'no_answer', label: 'बताना नहीं चाहते' },
    ],
  },
  {
    id: 'age',
    step: 4,
    label: 'आपका आयु वर्ग क्या है?',
    options: [
      { id: '18_25', label: '18–25 वर्ष' },
      { id: '26_35', label: '26–35 वर्ष' },
      { id: '36_45', label: '36–45 वर्ष' },
      { id: '46_60', label: '46–60 वर्ष' },
      { id: '61_plus', label: '61 वर्ष या अधिक' },
      { id: 'no_answer', label: 'बताना नहीं चाहते' },
    ],
  },
  {
    id: 'gender',
    step: 4,
    label: 'आपका लिंग क्या है?',
    options: [
      { id: 'female', label: 'महिला' },
      { id: 'male', label: 'पुरुष' },
      { id: 'other', label: 'अन्य' },
      { id: 'no_answer', label: 'बताना नहीं चाहते' },
    ],
  },
]

export const CONSENT_TEXT =
  'मैं 18 वर्ष या उससे अधिक उम्र का/की हूँ, अल्मोड़ा जिले में पंजीकृत मतदाता हूँ और ऊपर बताए उद्देश्य के लिए स्वेच्छा से सहमत हूँ।'

export const DISCLAIMER =
  'यह लोक Lens न्यूज़ का स्वैच्छिक ऑनलाइन सर्वे है। यह आधिकारिक मतदान या वैज्ञानिक जनमत सर्वेक्षण नहीं है। नतीजे केवल भाग लेने वालों की राय दिखाते हैं; इनसे चुनाव परिणाम का अनुमान नहीं लगाया जा सकता।'
