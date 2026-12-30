'use strict';

const crypto = require('crypto');

const MALE_FIRST_NAMES = Array.from(new Set([
  'Aarav', 'Vihaan', 'Arjun', 'Karan', 'Rohan', 'Harsh', 'Meet', 'Dev',
  'Parth', 'Yash', 'Manav', 'Krish', 'Sagar', 'Nikhil', 'Chirag', 'Darshan',
  'Dhruv', 'Jay', 'Kunal', 'Mayur', 'Nayan', 'Pranav', 'Rajiv', 'Rutvik',
  'Siddharth', 'Tushar', 'Utsav', 'Vivek', 'Zeel', 'Bhavin', 'Hardik', 'Kishan',
  'Sudhir', 'Tanmay', 'Sujal', 'Govind', 'Jagdish', 'Naveen', 'Utam', 'Vishav',
  'Janak', 'Aditya', 'Akash', 'Amit', 'Anil', 'Ankit', 'Ansh', 'Ashish',
  'Ayush', 'Bharat', 'Bhargav', 'Chetan', 'Deepak', 'Devansh', 'Dharmesh', 'Dipak',
  'Divyesh', 'Gaurav', 'Gautam', 'Harish', 'Hemant', 'Hiren', 'Hitesh', 'Ishaan',
  'Jatin', 'Jignesh', 'Jitendra', 'Kabir', 'Kalpesh', 'Kamlesh', 'Kartik', 'Keyur',
  'Kiran', 'Krunal', 'Laksh', 'Mahesh', 'Manish', 'Mehul', 'Mihir', 'Milan',
  'Mohit', 'Mukul', 'Naitik', 'Narendra', 'Neeraj', 'Nilesh', 'Niraj', 'Nitin',
  'Omkar', 'Pankaj', 'Paresh', 'Piyush', 'Pradeep', 'Prajwal', 'Prashant', 'Pratik',
  'Prem', 'Rahul', 'Raj', 'Rakesh', 'Ramesh', 'Ravi', 'Rishi', 'Ronak',
  'Roshan', 'Rudra', 'Sachin', 'Sahil', 'Sanket', 'Satyam', 'Shaurya', 'Shivam',
  'Shubham', 'Snehal', 'Soham', 'Subhash', 'Sumit', 'Sunil', 'Suraj', 'Suresh',
  'Tarun', 'Tejas', 'Uday', 'Umang', 'Vaibhav', 'Varun', 'Vatsal', 'Vedant',
  'Vijay', 'Vikas', 'Vikram', 'Vimal', 'Vinay', 'Vipul', 'Viral', 'Vishal',
  'Yashwant', 'Yogesh', 'Yuvraj', 'Zubin',
]));

const FEMALE_FIRST_NAMES = Array.from(new Set([
  'Priya', 'Diya', 'Sneha', 'Neha', 'Ananya', 'Kavya', 'Riya', 'Pooja',
  'Nidhi', 'Tanvi', 'Isha', 'Mansi', 'Aarti', 'Bhavika', 'Charmi', 'Dhara',
  'Foram', 'Gauri', 'Hetal', 'Jahnvi', 'Khushi', 'Maitri', 'Nandini', 'Palak',
  'Roshni', 'Shreya', 'Urvi', 'Vidhi', 'Yashvi', 'Zalak', 'Krupa', 'Divya',
  'Aachal', 'Aditi', 'Aishwarya', 'Akanksha', 'Alka', 'Alpa', 'Ami', 'Amisha',
  'Anjali', 'Ankita', 'Anushka', 'Archana', 'Arpita', 'Asha', 'Asmita', 'Avani',
  'Bansi', 'Bhavna', 'Bhumi', 'Binal', 'Chandni', 'Chhaya', 'Dakshaben', 'Devanshi',
  'Disha', 'Drashti', 'Ekta', 'Falguni', 'Geeta', 'Gopi', 'Grishma', 'Harsha',
  'Heena', 'Heli', 'Hina', 'Hiral', 'Ishita', 'Jagruti', 'Janvi', 'Jaya',
  'Jigna', 'Jinal', 'Jyoti', 'Kajal', 'Kalpana', 'Kamini', 'Kanchan', 'Komal',
  'Krina', 'Kriti', 'Lata', 'Laxmi', 'Madhuri', 'Mahima', 'Mamta', 'Manisha',
  'Meera', 'Megha', 'Minal', 'Mira', 'Mital', 'Monika', 'Naina', 'Namrata',
  'Neha', 'Nikita', 'Nilam', 'Nirali', 'Nisha', 'Nita', 'Niyati', 'Pallavi',
  'Pankti', 'Parul', 'Payal', 'Pinal', 'Prachi', 'Pragya', 'Pranjal', 'Pratibha',
  'Preeti', 'Prerna', 'Priti', 'Purvi', 'Rachana', 'Radha', 'Radhika', 'Rajvi',
  'Rashmi', 'Reema', 'Rekha', 'Riddhi', 'Rina', 'Ritu', 'Roshani', 'Ruchi',
  'Rutu', 'Sadhana', 'Sakshi', 'Saloni', 'Sangeeta', 'Sanjana', 'Sapna', 'Sarita',
  'Sejal', 'Shilpa', 'Shivani', 'Shraddha', 'Simran', 'Sonal', 'Sonam', 'Srishti',
  'Suman', 'Sunita', 'Swati', 'Tejal', 'Trupti', 'Twinkle', 'Urvashi', 'Vaishali',
  'Vandana', 'Varsha', 'Veena', 'Vibha', 'Vrinda', 'Yamini', 'Yogita',
]));

const MIDDLE_NAMES = Array.from(new Set([
  'Rameshbhai', 'Maheshbhai', 'Sureshbhai', 'Dineshbhai', 'Mukeshbhai',
  'Hiteshbhai', 'Pareshbhai', 'Nareshbhai', 'Prakashbhai', 'Kishorbhai',
  'Bharatbhai', 'Rajeshbhai', 'Yogeshbhai', 'Kamleshbhai', 'Ashokbhai', 'Vinodbhai',
  'Amritbhai', 'Anilbhai', 'Arvindbhai', 'Babubhai', 'Balvantbhai', 'Bhagwanbhai',
  'Bhikhabhai', 'Bipinbhai', 'Chandubhai', 'Chimanbhai', 'Dahyalal', 'Dalpatbhai',
  'Devjibhai', 'Dhirubhai', 'Dilipbhai', 'Gautambhai', 'Ghanshyambhai', 'Girishbhai',
  'Gordhanbhai', 'Govindbhai', 'Harshadbhai', 'Hashmukhbhai', 'Hemantbhai', 'Hirabhai',
  'Ishwarbhai', 'Jagdishbhai', 'Jashwantbhai', 'Jayantilal', 'Jitendrabhai', 'Kantilal',
  'Karshanbhai', 'Keshavbhai', 'Kiritbhai', 'Laljibhai', 'Laxmanbhai', 'Madanbhai',
  'Maganbhai', 'Manharbhai', 'Manojbhai', 'Mansukhbhai', 'Mohanbhai', 'Nanjibhai',
  'Naranbhai', 'Natvarlal', 'Navinbhai', 'Nileshbhai', 'Nitinbhai', 'Pankajbhai',
  'Paragbhai', 'Popatbhai', 'Pravinbhai', 'Premjibhai', 'Purushottambhai', 'Rajubhai',
  'Ramanbhai', 'Ranchhodbhai', 'Rasikbhai', 'Ratilal', 'Ravibhai', 'Ravjibhai',
  'Sanjaybhai', 'Shaileshbhai', 'Shankarbhai', 'Shantilal', 'Somabhai', 'Subhashbhai',
  'Sunilbhai', 'Umeshbhai', 'Vasantbhai', 'Vijaybhai', 'Vithalbhai',
]));

const SURNAMES = Array.from(new Set([
  'Patel', 'Shah', 'Desai', 'Mehta', 'Joshi', 'Parmar', 'Solanki', 'Chauhan',
  'Rathod', 'Vaghela', 'Bhatt', 'Trivedi', 'Prajapati', 'Modi', 'Gohil', 'Jadeja',
  'Thakor', 'Chaudhary', 'Pandya', 'Dave', 'Suthar', 'Khatri', 'Makwana', 'Zala',
  'Barot', 'Mistry', 'Kansara', 'Panchal', 'Acharya', 'Amin', 'Baria', 'Bhagat',
  'Bhatia', 'Bhavsar', 'Bhoi', 'Chavda', 'Choksi', 'Contractor', 'Dabhi', 'Dalal',
  'Damor', 'Darji', 'Devani', 'Dhaduk', 'Dholakia', 'Doshi', 'Gajjar', 'Gandhi',
  'Garchar', 'Ghelani', 'Gohel', 'Goswami', 'Goyal', 'Halpati', 'Hingu', 'Jadav',
  'Jani', 'Jhala', 'Kachhia', 'Kadia', 'Kagdi', 'Kalsariya', 'Kamdar', 'Kapadia',
  'Karia', 'Khant', 'Kharadi', 'Kotecha', 'Kothari', 'Kulkarni', 'Lakhani', 'Limbachiya',
  'Luhar', 'Machi', 'Mahida', 'Maitreya', 'Majmudar', 'Mali', 'Maniar', 'Maru',
  'Mavani', 'Mer', 'Mori', 'Munshi', 'Naik', 'Nayi', 'Oza', 'Padhiyar',
  'Pagi', 'Palkhiwala', 'Parikh', 'Patil', 'Pithadiya', 'Purohit', 'Rabari', 'Rana',
  'Raval', 'Rawal', 'Ray', 'Ruparel', 'Sanghvi', 'Soni', 'Sorthiya', 'Suryavanshi',
  'Tailor', 'Tank', 'Tandel', 'Thakkar', 'Upadhyay', 'Vaidya', 'Vala', 'Valand',
  'Vankar', 'Vasava', 'Vashi', 'Viradiya', 'Vyas', 'Waghela', 'Yadav', 'Zaveri',
]));

const VALID_ROLES = ['citizen', 'college', 'student'];
const SCHOOL_GRADES = ['9', '10', '11', '12'];

function pickRandom(arr) {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  return arr[crypto.randomInt(0, arr.length)];
}

function shuffledCopy(arr) {
  const copy = [...(arr || [])];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function buildRandomDobForRole(role, grade = '10') {
  const currentYear = new Date().getUTCFullYear();
  let minYear;
  let maxYear;

  if (role === 'student') {
    const g = String(grade || '10');
    const ageMap = {
      '9': [14, 15],
      '10': [15, 16],
      '11': [16, 17],
      '12': [17, 18],
    };
    const [minAge, maxAge] = ageMap[g] || [15, 17];
    minYear = currentYear - maxAge;
    maxYear = currentYear - minAge;
  } else if (role === 'college') {
    minYear = currentYear - 23;
    maxYear = currentYear - 19;
  } else {
    minYear = currentYear - 45;
    maxYear = currentYear - 19;
  }

  const year = crypto.randomInt(minYear, maxYear + 1);
  const month = crypto.randomInt(1, 13);
  const day = crypto.randomInt(1, 29);
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

function buildRandomPerson(role, grade = '10') {
  const gender = crypto.randomInt(0, 2) === 0 ? 'MALE' : 'FEMALE';
  const firstName = pickRandom(gender === 'MALE' ? MALE_FIRST_NAMES : FEMALE_FIRST_NAMES);
  const middleName = pickRandom(MIDDLE_NAMES);
  const surname = pickRandom(SURNAMES);

  const dateOfBirth = buildRandomDobForRole(role, grade);
  if (role === 'citizen') {
    return {
      gender,
      name: `${firstName} ${middleName}`,
      fullName: `${firstName} ${middleName}`,
      surname,
      dateOfBirth,
    };
  }
  return {
    gender,
    name: `${firstName} ${middleName} ${surname}`,
    fullName: `${firstName} ${middleName} ${surname}`,
    surname: '',
    dateOfBirth,
  };
}

async function findInstituteViaSearch(g3qClient, kind, queries) {
  for (const q of queries) {
    const res = await g3qClient.searchInstitutes(kind, q, 40).catch(() => null);
    if (res && Array.isArray(res.items) && res.items.length > 0) {
      return res.items;
    }
  }
  return [];
}

async function pickInstituteForRole(g3qClient, districts, role) {
  const isCollege = role === 'college';
  const attempts = isCollege
    ? shuffledCopy(districts).slice(0, 6).map((dist) => ({ dist, tal: pickRandom(dist.talukas) }))
    : shuffledCopy(districts).slice(0, 8).map((dist) => ({ dist, tal: pickRandom(dist.talukas) })).filter((p) => p.tal);

  for (const { dist, tal } of attempts) {
    const res = isCollege
      ? await g3qClient.getCollegesByDistrict(dist.id).catch(() => null)
      : await g3qClient.getSchoolsByTaluka(dist.id, tal.id).catch(() => null);
    if (res && Array.isArray(res.items) && res.items.length > 0) {
      return {
        district: dist,
        taluka: tal,
        institutes: res.items,
        institute: pickRandom(res.items),
      };
    }
  }

  const kind = isCollege ? 'colleges' : 'schools';
  const queries = isCollege
    ? ['college', 'arts', 'science', 'commerce', 'institute', 'polytechnic', 'gujarat', 'a', 's']
    : ['school', 'high', 'vidyalaya', 'primary', 'secondary', 'madhyamik', 'gujarat', 'a', 's'];
  const items = await findInstituteViaSearch(g3qClient, kind, queries);
  if (items.length === 0) return null;

  const picked = pickRandom(items);
  const matchedDist = picked.districtId
    ? districts.find((d) => Number(d.id) === Number(picked.districtId))
    : null;
  const dist = matchedDist || pickRandom(districts);
  return {
    district: dist,
    taluka: pickRandom(dist.talukas),
    institutes: items,
    institute: picked,
  };
}

/**
 * Generates realistic, registration-ready random signup details for Citizen,
 * College Student, School Student, or a random category ('any').
 */
async function generateRandomProfile({ g3qClient, role = 'citizen' } = {}) {
  const requested = String(role || 'citizen').trim().toLowerCase();
  let resolvedRole;
  if (requested === 'any' || requested === 'random') {
    resolvedRole = pickRandom(VALID_ROLES);
  } else if (requested === 'school') {
    resolvedRole = 'student';
  } else if (VALID_ROLES.includes(requested)) {
    resolvedRole = requested;
  } else {
    const err = new Error('Role must be citizen, college, student, or any.');
    err.status = 400;
    throw err;
  }

  const grade = resolvedRole === 'student' ? pickRandom(SCHOOL_GRADES) : '';
  const person = buildRandomPerson(resolvedRole, grade);

  const distData = g3qClient ? await g3qClient.getDistricts('en') : { districts: [] };
  const districts = (distData?.districts || []).filter(
    (d) => d && d.id != null && Array.isArray(d.talukas) && d.talukas.length > 0
  );

  if (districts.length === 0) {
    throw new Error('Could not load Gujarat districts for random profile generation.');
  }

  let selectedDistrict = pickRandom(districts);
  let selectedTaluka = pickRandom(selectedDistrict.talukas);
  let institutes = [];
  let selectedInstitute = null;

  if ((resolvedRole === 'college' || resolvedRole === 'student') && g3qClient) {
    const hit = await pickInstituteForRole(g3qClient, districts, resolvedRole);
    if (hit) {
      selectedDistrict = hit.district;
      selectedTaluka = hit.taluka;
      institutes = hit.institutes;
      selectedInstitute = hit.institute;
    }
  }

  return {
    role: resolvedRole,
    name: person.name,
    fullName: person.fullName,
    surname: person.surname,
    dateOfBirth: person.dateOfBirth,
    gender: person.gender,
    grade,
    districtId: Number(selectedDistrict.id),
    districtName: selectedDistrict.nameEn || selectedDistrict.name,
    talukaId: Number(selectedTaluka.id),
    talukaName: selectedTaluka.nameEn || selectedTaluka.name,
    instituteId: selectedInstitute ? Number(selectedInstitute.id) : null,
    instituteName: selectedInstitute ? selectedInstitute.name : null,
    institutes,
  };
}

module.exports = {
  VALID_ROLES,
  SCHOOL_GRADES,
  MALE_FIRST_NAMES,
  FEMALE_FIRST_NAMES,
  MIDDLE_NAMES,
  SURNAMES,
  buildRandomDobForRole,
  buildRandomPerson,
  generateRandomProfile,
};
