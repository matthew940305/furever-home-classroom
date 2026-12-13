-- FurEver Home — Five Useful Queries (Assignment Part I)

-- Query 1: List all animals available for adoption, with their shelter and age
SELECT * FROM available_animals;

-- Query 2: Find the animals that have waited the longest (Top 5)
SELECT animal_id, name, species, intake_date,
       DATEDIFF(CURDATE(), intake_date) AS days_in_shelter
FROM animal
WHERE status = 'available'
ORDER BY days_in_shelter DESC
LIMIT 5;

-- Query 3: Identify available animals with no applications
SELECT a.animal_id, a.name, a.species
FROM animal a
WHERE a.status = 'available'
  AND NOT EXISTS (
    SELECT 1 FROM application ap
    WHERE ap.animal_id = a.animal_id
  );

-- Query 4: Show all pending applications with adopter and animal details (oldest first)
SELECT ap.application_id, ap.apply_date,
       ad.name AS adopter_name, ad.phone,
       an.name AS animal_name
FROM application ap
JOIN adopter ad ON ap.adopter_id = ad.adopter_id
JOIN animal an ON ap.animal_id = an.animal_id
WHERE ap.status = 'pending'
ORDER BY ap.apply_date ASC;

-- Query 5: View an adopter's application history
SELECT ap.application_id, an.name AS animal_name,
       ap.apply_date, ap.status, ado.adoption_date
FROM application ap
JOIN animal an ON ap.animal_id = an.animal_id
LEFT JOIN adoption ado ON ap.application_id = ado.application_id
WHERE ap.adopter_id = 101
ORDER BY ap.apply_date DESC;
