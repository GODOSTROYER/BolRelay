/**
 * Latin, Hindi and Marathi spellings of the same proper name. Each row is one name,
 * spelt differently: never a nickname, an old name ("Bombay") or a nearby place.
 *
 * Keep this list small. Left out on purpose, because a spelling could be read as
 * something else: names that are also ordinary words (सूरत, कदम, काले, कल्याण, धुले,
 * Bid, More), and names whose Devanagari form is shared with a different place
 * (अमरावती is both Amravati and Amaravati). An unlisted name is matched exactly as said.
 */
export const NAME_SPELLINGS: readonly (readonly string[])[] = [
  // Cities
  ['Nagpur', 'नागपुर', 'नागपूर'],
  ['Pune', 'पुणे'],
  ['Mumbai', 'मुंबई', 'मुम्बई'],
  ['Nashik', 'Nasik', 'नासिक', 'नाशिक'],
  ['Thane', 'ठाणे'],
  ['Kolhapur', 'कोल्हापुर', 'कोल्हापूर'],
  ['Solapur', 'Sholapur', 'सोलापुर', 'सोलापूर', 'शोलापुर'],
  ['Satara', 'सतारा', 'सातारा'],
  ['Sangli', 'सांगली'],
  ['Jalgaon', 'जलगांव', 'जळगाव'],
  ['Latur', 'लातूर', 'लातुर'],
  ['Nanded', 'नांदेड'],
  ['Akola', 'अकोला'],
  ['Wardha', 'वर्धा'],
  ['Indore', 'इंदौर', 'इंदूर'],
  ['Bhopal', 'भोपाल', 'भोपाळ'],
  ['Delhi', 'दिल्ली'],
  ['Hyderabad', 'हैदराबाद'],
  ['Ahmedabad', 'अहमदाबाद'],
  ['Jaipur', 'जयपुर', 'जयपूर'],
  ['Kanpur', 'कानपुर', 'कानपूर'],
  ['Lucknow', 'लखनऊ'],
  ['Chennai', 'चेन्नई'],
  ['Kolkata', 'कोलकाता'],
  ['Bengaluru', 'बेंगलुरु', 'बेंगळुरू'],
  // Surnames
  ['Joshi', 'जोशी'],
  ['Mehta', 'मेहता'],
  ['Patil', 'पाटिल', 'पाटील'],
  ['Kulkarni', 'कुलकर्णी'],
  ['Deshmukh', 'देशमुख'],
  ['Sharma', 'शर्मा'],
];
