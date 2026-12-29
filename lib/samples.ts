// Sample buttons (requirements R6). Fixed text and fixed specialties: no AI call,
// so they cost nothing and do not use the daily AI limit.
// The combinations show how the system works. They are not medical judgments.
export type Sample = { id: string; label: string; text: string; specialties: string[] };

export const SAMPLES: Sample[] = [
  {
    id: "facial",
    label: "Facial injury",
    text: "Fell from a bicycle. Deep cut on the cheek, broken front teeth, hit the head and was briefly unconscious.",
    specialties: ["neurosurgery", "oral_surgery", "plastic_surgery"],
  },
  {
    id: "pregnant",
    label: "Pregnant patient",
    text: "Pregnant woman, 32 weeks. Sudden severe headache and blurred vision.",
    specialties: ["obstetrics", "emergency"],
  },
  {
    id: "battery",
    label: "Child swallowed a battery",
    text: "Toddler swallowed a small button battery about 20 minutes ago.",
    specialties: ["pediatrics", "ent"],
  },
];
