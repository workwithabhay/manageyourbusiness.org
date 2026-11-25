import { FormFieldType, FormTemplateType } from '../../../shared/enums/form.enum';
import { IFormFieldDefinition } from '../formField.types';

export const PREDEFINED_TEMPLATES: Record<
  FormTemplateType,
  { name: string; description: string; fields: IFormFieldDefinition[] }
> = {
  [FormTemplateType.GYM]: {
    name: 'Gym & Fitness Centre Registration',
    description: 'Comprehensive registration form for gyms, health clubs, and fitness studios',
    fields: [
      {
        key: 'firstName',
        label: 'First Name',
        type: FormFieldType.TEXT,
        required: true,
        placeholder: 'e.g. John',
        order: 1,
        isSystemField: true
      },
      {
        key: 'lastName',
        label: 'Last Name',
        type: FormFieldType.TEXT,
        required: false,
        placeholder: 'e.g. Doe',
        order: 2,
        isSystemField: true
      },
      {
        key: 'phone',
        label: 'Phone Number',
        type: FormFieldType.PHONE,
        required: true,
        placeholder: '10-digit mobile number',
        order: 3,
        isSystemField: true
      },
      {
        key: 'email',
        label: 'Email Address',
        type: FormFieldType.EMAIL,
        required: false,
        placeholder: 'john.doe@example.com',
        order: 4,
        isSystemField: true
      },
      {
        key: 'gender',
        label: 'Gender',
        type: FormFieldType.SELECT,
        required: false,
        options: ['MALE', 'FEMALE', 'OTHER', 'PREFER_NOT_TO_SAY'],
        order: 5,
        isSystemField: true
      },
      {
        key: 'dateOfBirth',
        label: 'Date of Birth',
        type: FormFieldType.DATE,
        required: false,
        order: 6,
        isSystemField: true
      },
      {
        key: 'fitnessGoal',
        label: 'Primary Fitness Goal',
        type: FormFieldType.SELECT,
        required: true,
        options: [
          'Weight Loss',
          'Muscle Building',
          'Endurance & Cardio',
          'Flexibility & Mobility',
          'General Fitness'
        ],
        order: 7,
        isSystemField: false
      },
      {
        key: 'bloodGroup',
        label: 'Blood Group',
        type: FormFieldType.SELECT,
        required: false,
        options: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'],
        order: 8,
        isSystemField: false
      },
      {
        key: 'preferredTimeSlot',
        label: 'Preferred Workout Slot',
        type: FormFieldType.SELECT,
        required: false,
        options: ['Morning (6 AM - 10 AM)', 'Afternoon (11 AM - 4 PM)', 'Evening (5 PM - 10 PM)'],
        order: 9,
        isSystemField: false
      },
      {
        key: 'medicalConditions',
        label: 'Medical Conditions / Injuries (if any)',
        type: FormFieldType.TEXTAREA,
        required: false,
        placeholder: 'Please disclose any heart conditions, asthma, back injuries, etc.',
        order: 10,
        isSystemField: false
      }
    ]
  },

  [FormTemplateType.PG_HOSTEL]: {
    name: 'PG & Hostel Admission Form',
    description: 'Detailed onboarding form for hostel residents and paying guests',
    fields: [
      {
        key: 'firstName',
        label: 'First Name',
        type: FormFieldType.TEXT,
        required: true,
        placeholder: 'e.g. Rahul',
        order: 1,
        isSystemField: true
      },
      {
        key: 'lastName',
        label: 'Last Name',
        type: FormFieldType.TEXT,
        required: false,
        placeholder: 'e.g. Sharma',
        order: 2,
        isSystemField: true
      },
      {
        key: 'phone',
        label: 'Resident Phone Number',
        type: FormFieldType.PHONE,
        required: true,
        placeholder: '10-digit mobile number',
        order: 3,
        isSystemField: true
      },
      {
        key: 'email',
        label: 'Email Address',
        type: FormFieldType.EMAIL,
        required: false,
        placeholder: 'rahul.sharma@example.com',
        order: 4,
        isSystemField: true
      },
      {
        key: 'gender',
        label: 'Gender',
        type: FormFieldType.SELECT,
        required: true,
        options: ['MALE', 'FEMALE', 'OTHER'],
        order: 5,
        isSystemField: true
      },
      {
        key: 'dateOfBirth',
        label: 'Date of Birth',
        type: FormFieldType.DATE,
        required: false,
        order: 6,
        isSystemField: true
      },
      {
        key: 'roomType',
        label: 'Preferred Room Sharing',
        type: FormFieldType.SELECT,
        required: true,
        options: ['Single Occupancy', 'Double Sharing', 'Triple Sharing', 'Four Sharing'],
        order: 7,
        isSystemField: false
      },
      {
        key: 'collegeOrOffice',
        label: 'College / Workplace Name',
        type: FormFieldType.TEXT,
        required: false,
        placeholder: 'Company or university name',
        order: 8,
        isSystemField: false
      },
      {
        key: 'guardianName',
        label: 'Parent / Guardian Name',
        type: FormFieldType.TEXT,
        required: true,
        placeholder: 'Emergency contact / guardian',
        order: 9,
        isSystemField: false
      },
      {
        key: 'guardianPhone',
        label: 'Guardian Phone Number',
        type: FormFieldType.PHONE,
        required: true,
        placeholder: '10-digit guardian mobile number',
        order: 10,
        isSystemField: false
      },
      {
        key: 'vehicleNumber',
        label: 'Vehicle Number (if any)',
        type: FormFieldType.TEXT,
        required: false,
        placeholder: 'e.g. DL 01 AB 1234',
        order: 11,
        isSystemField: false
      }
    ]
  },

  [FormTemplateType.LIBRARY]: {
    name: 'Library & Study Hall Membership Form',
    description: 'Registration form for self-study halls, reading rooms, and co-study spaces',
    fields: [
      {
        key: 'firstName',
        label: 'First Name',
        type: FormFieldType.TEXT,
        required: true,
        placeholder: 'e.g. Priya',
        order: 1,
        isSystemField: true
      },
      {
        key: 'lastName',
        label: 'Last Name',
        type: FormFieldType.TEXT,
        required: false,
        placeholder: 'e.g. Verma',
        order: 2,
        isSystemField: true
      },
      {
        key: 'phone',
        label: 'Phone Number',
        type: FormFieldType.PHONE,
        required: true,
        placeholder: '10-digit mobile number',
        order: 3,
        isSystemField: true
      },
      {
        key: 'email',
        label: 'Email Address',
        type: FormFieldType.EMAIL,
        required: false,
        placeholder: 'priya.verma@example.com',
        order: 4,
        isSystemField: true
      },
      {
        key: 'studyPurpose',
        label: 'Target Exam / Preparation Field',
        type: FormFieldType.SELECT,
        required: true,
        options: [
          'UPSC / Civil Services',
          'State PCS',
          'Engineering (GATE / JEE)',
          'Medical (NEET / USMLE)',
          'CA / CS / Finance',
          'General Self Study'
        ],
        order: 5,
        isSystemField: false
      },
      {
        key: 'shiftPreference',
        label: 'Preferred Study Shift',
        type: FormFieldType.SELECT,
        required: true,
        options: [
          'Full Day (24 Hours)',
          'Morning Shift (6 AM - 2 PM)',
          'Evening Shift (2 PM - 10 PM)',
          'Night Shift (10 PM - 6 AM)'
        ],
        order: 6,
        isSystemField: false
      },
      {
        key: 'seatPreference',
        label: 'Desk Type',
        type: FormFieldType.SELECT,
        required: false,
        options: ['Reserved AC Desk', 'Regular Non-AC Desk', 'Floating Desk'],
        order: 7,
        isSystemField: false
      }
    ]
  },

  [FormTemplateType.YOGA]: {
    name: 'Yoga Studio Registration',
    description: 'Registration form for yoga practitioners and wellness studios',
    fields: [
      {
        key: 'firstName',
        label: 'First Name',
        type: FormFieldType.TEXT,
        required: true,
        placeholder: 'e.g. Ananya',
        order: 1,
        isSystemField: true
      },
      {
        key: 'lastName',
        label: 'Last Name',
        type: FormFieldType.TEXT,
        required: false,
        placeholder: 'e.g. Sen',
        order: 2,
        isSystemField: true
      },
      {
        key: 'phone',
        label: 'Phone Number',
        type: FormFieldType.PHONE,
        required: true,
        placeholder: '10-digit mobile number',
        order: 3,
        isSystemField: true
      },
      {
        key: 'email',
        label: 'Email Address',
        type: FormFieldType.EMAIL,
        required: false,
        placeholder: 'ananya.sen@example.com',
        order: 4,
        isSystemField: true
      },
      {
        key: 'experienceLevel',
        label: 'Yoga Experience Level',
        type: FormFieldType.SELECT,
        required: true,
        options: ['Beginner (First Time)', 'Intermediate (1-2 Years)', 'Advanced (3+ Years)'],
        order: 5,
        isSystemField: false
      },
      {
        key: 'batchPreference',
        label: 'Preferred Batch',
        type: FormFieldType.SELECT,
        required: true,
        options: ['Morning Batch (6:30 AM - 7:30 AM)', 'Evening Batch (6:00 PM - 7:00 PM)', 'Weekend Special'],
        order: 6,
        isSystemField: false
      },
      {
        key: 'healthIssues',
        label: 'Health Notes or Physical Limitations',
        type: FormFieldType.TEXTAREA,
        required: false,
        placeholder: 'e.g. joint pain, high BP, pregnancy, recent surgery',
        order: 7,
        isSystemField: false
      }
    ]
  },

  [FormTemplateType.GENERAL]: {
    name: 'General Business Membership Form',
    description: 'Standard multi-purpose customer registration form',
    fields: [
      {
        key: 'firstName',
        label: 'First Name',
        type: FormFieldType.TEXT,
        required: true,
        placeholder: 'e.g. Alex',
        order: 1,
        isSystemField: true
      },
      {
        key: 'lastName',
        label: 'Last Name',
        type: FormFieldType.TEXT,
        required: false,
        placeholder: 'e.g. Smith',
        order: 2,
        isSystemField: true
      },
      {
        key: 'phone',
        label: 'Phone Number',
        type: FormFieldType.PHONE,
        required: true,
        placeholder: '10-digit mobile number',
        order: 3,
        isSystemField: true
      },
      {
        key: 'email',
        label: 'Email Address',
        type: FormFieldType.EMAIL,
        required: false,
        placeholder: 'alex@example.com',
        order: 4,
        isSystemField: true
      },
      {
        key: 'gender',
        label: 'Gender',
        type: FormFieldType.SELECT,
        required: false,
        options: ['MALE', 'FEMALE', 'OTHER', 'PREFER_NOT_TO_SAY'],
        order: 5,
        isSystemField: true
      },
      {
        key: 'notes',
        label: 'Additional Remarks',
        type: FormFieldType.TEXTAREA,
        required: false,
        placeholder: 'Any special requests or inquiries',
        order: 6,
        isSystemField: false
      }
    ]
  },

  [FormTemplateType.CUSTOM]: {
    name: 'Custom Registration Form',
    description: 'Blank form canvas with required customer identifier fields',
    fields: [
      {
        key: 'firstName',
        label: 'First Name',
        type: FormFieldType.TEXT,
        required: true,
        placeholder: 'First name',
        order: 1,
        isSystemField: true
      },
      {
        key: 'lastName',
        label: 'Last Name',
        type: FormFieldType.TEXT,
        required: false,
        placeholder: 'Last name',
        order: 2,
        isSystemField: true
      },
      {
        key: 'phone',
        label: 'Phone Number',
        type: FormFieldType.PHONE,
        required: true,
        placeholder: 'Mobile phone number',
        order: 3,
        isSystemField: true
      },
      {
        key: 'email',
        label: 'Email Address',
        type: FormFieldType.EMAIL,
        required: false,
        placeholder: 'Email address',
        order: 4,
        isSystemField: true
      }
    ]
  }
};

