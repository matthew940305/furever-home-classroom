-- FurEver Home — MySQL 8.0+ BCNF Relational Schema
-- Matches Final Proposal Part II & Part III

CREATE DATABASE IF NOT EXISTS furever_home
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE furever_home;

CREATE TABLE shelter (
  shelter_id INT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  address VARCHAR(500) NOT NULL,
  phone VARCHAR(100) NOT NULL
);

CREATE TABLE animal (
  animal_id INT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  species VARCHAR(50) NOT NULL,
  breed VARCHAR(120) NOT NULL,
  sex CHAR(1) NULL CHECK (sex IN ('M', 'F')),
  birth_date DATE NULL,
  intake_date DATE NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'adopted')),
  shelter_id INT NOT NULL,
  CONSTRAINT fk_animal_shelter
    FOREIGN KEY (shelter_id) REFERENCES shelter(shelter_id)
    ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE adopter (
  adopter_id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  phone VARCHAR(50) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  address VARCHAR(500) NOT NULL,
  housing_type VARCHAR(30) NOT NULL CHECK (housing_type IN ('house', 'apartment', 'other')),
  has_yard BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE TABLE application (
  application_id INT AUTO_INCREMENT PRIMARY KEY,
  apply_date DATE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  adopter_id INT NOT NULL,
  animal_id INT NOT NULL,
  CONSTRAINT fk_application_adopter
    FOREIGN KEY (adopter_id) REFERENCES adopter(adopter_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_application_animal
    FOREIGN KEY (animal_id) REFERENCES animal(animal_id)
    ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE adoption (
  adoption_id INT AUTO_INCREMENT PRIMARY KEY,
  adoption_date DATE NOT NULL,
  fee DECIMAL(10, 2) NOT NULL DEFAULT 0.00 CHECK (fee >= 0),
  application_id INT NOT NULL UNIQUE,
  CONSTRAINT fk_adoption_application
    FOREIGN KEY (application_id) REFERENCES application(application_id)
    ON UPDATE CASCADE ON DELETE RESTRICT
);

CREATE TABLE medical_record (
  animal_id INT NOT NULL,
  record_no INT NOT NULL,
  record_type VARCHAR(50) NOT NULL,
  visit_date DATE NOT NULL,
  diagnosis VARCHAR(500) NOT NULL,
  treatment VARCHAR(500) NOT NULL,
  cost DECIMAL(10, 2) NOT NULL DEFAULT 0.00 CHECK (cost >= 0),
  PRIMARY KEY (animal_id, record_no),
  CONSTRAINT fk_medical_animal
    FOREIGN KEY (animal_id) REFERENCES animal(animal_id)
    ON UPDATE CASCADE ON DELETE CASCADE
);

CREATE VIEW available_animals AS
SELECT
  a.animal_id,
  a.name,
  a.species,
  a.breed,
  a.sex,
  TIMESTAMPDIFF(YEAR, a.birth_date, CURDATE()) AS age_years,
  s.name AS shelter_name
FROM animal a
JOIN shelter s ON a.shelter_id = s.shelter_id
WHERE a.status = 'available';
