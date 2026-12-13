export type UserRole = 'guest' | 'adopter' | 'staff';

export interface AdopterProfile {
  adopter_id: number;
  name: string;
  phone: string;
  email: string;
  address: string;
  housing_type: 'house' | 'apartment' | 'other';
  has_yard: boolean;
}

export interface AuthState {
  role: UserRole;
  adopter?: AdopterProfile;
  staffName?: string;
}

export interface Shelter {
  shelter_id: number;
  name: string;
  address: string;
  phone: string;
  available_count?: number;
  total_count?: number;
}

export interface Animal {
  animal_id: number;
  name: string;
  species: string;
  breed: string;
  sex: 'M' | 'F' | null;
  birth_date: string | null;
  intake_date: string | null;
  status: 'available' | 'adopted';
  shelter_id: number;
  shelter_name: string;
  shelter_address?: string;
  shelter_phone?: string;
  days_in_shelter: number | null;
  medical_count?: number;
  is_reserved?: boolean;
}

export interface MedicalRecord {
  animal_id: number;
  record_no: number;
  record_type: string;
  visit_date: string;
  diagnosis?: string;
  treatment?: string;
  cost?: number;
}

export interface MyApplication {
  application_id: number;
  apply_date: string;
  status: 'pending' | 'approved' | 'rejected';
  animal_id: number;
  animal_name: string;
  species: string;
  breed: string;
  sex: 'M' | 'F' | null;
  animal_status: 'available' | 'adopted';
  shelter_name: string;
  adoption_id: number | null;
  adoption_date: string | null;
  fee: number | null;
}

export interface StaffApplication {
  application_id: number;
  apply_date: string;
  status: 'pending' | 'approved' | 'rejected';
  adopter_id: number;
  adopter_name: string;
  adopter_phone: string;
  adopter_email: string;
  adopter_address: string;
  housing_type: string;
  has_yard: boolean;
  animal_id: number;
  animal_name: string;
  species: string;
  breed: string;
  sex: 'M' | 'F' | null;
  intake_date: string | null;
  animal_status: 'available' | 'adopted';
  shelter_id: number;
  shelter_name: string;
  adoption_id: number | null;
  adoption_date: string | null;
  fee: number | null;
  has_other_approved_application?: boolean;
}

export interface FilterOptions {
  shelters: Array<{ shelter_id: number; name: string; available_count: number }>;
  species: Array<{ species: string; count: number }>;
  breeds: Array<{ breed: string; count: number }>;
}
