import type { DemoLead } from './types.js';

// The dataset's third round of leads (pool-zh-CN.ts tells the same story in
// Chinese, the same people in the same order): the lead pool's. Two new
// leads nobody has been given yet, two the daily recall took back to the
// pool after they went quiet, and two quiet long enough that their owners
// were warned this morning they go back tomorrow (populateDemo).
export const enPool: { readonly leads: readonly DemoLead[] } = {
  leads: [
    {
      name: 'Demo Person 141',
      mailbox: 'sophia.turner',
      company: 'Demo Company 19',
      message:
        'Website enquiry:\n\nHello, I work in Demo Company 19’s after-sales service centre for southern China. Our engineers handle hospital equipment installations, preventive maintenance and repairs, and the visits are planned in spreadsheets and chat groups today.\n\nWe would like engineers’ visits, spare parts and service reports in one system, with each hospital’s history at hand. Could someone show us how this would work? About 40 engineers would use it.',
      companyDescription:
        'Demo Company 19 is a Shenzhen-based maker of medical devices: patient monitoring, in-vitro diagnostics and medical imaging, sold in many countries.\n\nSophia Turner works in the after-sales service centre for southern China, which plans about 40 engineers’ installations, maintenance and repairs at hospitals.',
      address: 'Demo address, Test City',
    },
    {
      name: 'Demo Person 142',
      mailbox: 'owen.hayward',
      company: 'Demo Prospect 97',
      message:
        'Downloaded the white paper on corporate travel operations and asked to be contacted.\n\nHe works in Demo Prospect 97’s corporate travel business, in a team that onboards new corporate clients: contracts, travel policies and the clients’ approvers are set up by hand, and the onboarding status lives in a shared sheet. He wants to know whether the onboarding could be tracked as a process with tasks and reminders.',
      companyDescription:
        'Demo Prospect 97 Group is a Shanghai-based online travel company: hotels, flights, trains and corporate travel.\n\nOwen Hayward is in the corporate travel business, onboarding new corporate clients, their travel policies and approvers.',
      address: 'Demo address, Test City',
    },
    {
      name: 'Demo Person 143',
      mailbox: 'lucy.bennett',
      company: 'Demo Company 18',
      message:
        'Trade show visitor: a project coordinator in one of Demo Company 18’s regional project delivery teams, interested in installation projects and acceptance.\n\nHer team runs dozens of installation projects at once, each with site surveys, installers from partners and a customer acceptance at the end, and the paperwork goes back and forth by email. She took our brochure and asked for a call.',
      companyDescription:
        'Demo Company 18 is a Hangzhou-based maker of video surveillance and IoT products, with projects across China and abroad.\n\nLucy Bennett coordinates installation projects in a regional delivery team: site surveys, partners’ installers and customer acceptance.',
      address: 'Demo address, Test City',
    },
    {
      name: 'Demo Person 144',
      mailbox: 'aaron.mills',
      company: 'Demo Prospect 98',
      message:
        'Found us searching for merchant onboarding tools and filled in the contact form.\n\nHe is in a Demo Prospect 98 city team that signs up local merchants. Visits, contracts and the documents each merchant sends are tracked by every salesperson in their own way, and the managers ask for weekly figures by hand. He wants to see a demo but said the budget would only be decided next year.',
      companyDescription:
        'Demo Prospect 98 is a Beijing-based platform for local services: food delivery, in-store dining, hotels and travel.\n\nAaron Mills is in a city team that signs up local merchants and wants their visits, contracts and documents in one place.',
      address: 'Demo address, Test City',
    },
    {
      name: 'Demo Person 145',
      mailbox: 'emma.collins',
      company: 'Demo Prospect 99',
      message:
        'Introduced by a partner: an IT manager in one of Demo Prospect 99’s dealer support teams.\n\nThe team helps dealers with showroom systems, training and the questions they raise; the questions come in by phone, email and chat, and nothing says which ones are still open. She wants a service desk for the dealers, and maybe a portal where dealers see their own questions.',
      companyDescription:
        'Demo Prospect 99 is a Shenzhen-based maker of electric vehicles and batteries.\n\nEmma Collins is an IT manager in a dealer support team, which helps dealers with showroom systems, training and their questions.',
      address: 'Demo address, Test City',
    },
    {
      name: 'Demo Person 146',
      mailbox: 'daniel.price',
      company: 'Demo Prospect 100',
      message:
        'Outbound call: we reached the head of a small operations team in one of Demo Prospect 100’s Shenzhen branches.\n\nThe team keeps track of branch facilities, the contractors who maintain them and their inspections in spreadsheets. He was interested in moving them online but needs to check what the bank’s IT department allows first.',
      companyDescription:
        'Demo Prospect 100 is a Shenzhen-based commercial bank with branches across China.\n\nDaniel Price heads a small operations team at a branch, keeping track of its facilities, the contractors maintaining them and their inspections.',
      address: 'Demo address, Test City',
    },
  ],
};
