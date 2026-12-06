"""Server-owned aptitude question bank for hiring assessments."""

from typing import Optional


APTITUDE_QUESTION_BANK = [
    {
        "id": "number-sequence-1",
        "prompt": "What number comes next: 2, 6, 12, 20, 30, …?",
        "options": ["36", "40", "42", "44"],
        "answer": 2,
    },
    {
        "id": "logic-glims-1",
        "prompt": "All glims are norks. Some norks are blims. Can we conclude that some glims are blims?",
        "options": ["Yes", "No", "Cannot be determined", "Only if all norks are blims"],
        "answer": 2,
    },
    {
        "id": "rate-machines-1",
        "prompt": "Five machines make five parts in five minutes. How long do 100 machines take to make 100 parts?",
        "options": ["5 minutes", "20 minutes", "100 minutes", "1 minute"],
        "answer": 0,
    },
    {
        "id": "ratio-group-1",
        "prompt": "A group is split in a 3:5 ratio. If there are 40 people, how many are in the smaller group?",
        "options": ["10", "15", "20", "25"],
        "answer": 1,
    },
    {
        "id": "percentage-1",
        "prompt": "What is 15% of 200?",
        "options": ["20", "25", "30", "35"],
        "answer": 2,
    },
    {
        "id": "sequence-doubling-1",
        "prompt": "What number comes next: 3, 7, 15, 31, …?",
        "options": ["47", "55", "62", "63"],
        "answer": 3,
    },
    {
        "id": "average-speed-1",
        "prompt": "A car travels 120 kilometres in 2 hours. What is its average speed?",
        "options": ["40 km/h", "60 km/h", "80 km/h", "120 km/h"],
        "answer": 1,
    },
    {
        "id": "calendar-1",
        "prompt": "If today is Tuesday, what day will it be 10 days from now?",
        "options": ["Thursday", "Friday", "Saturday", "Sunday"],
        "answer": 1,
    },
    {
        "id": "discount-1",
        "prompt": "An item costs 500 before a 20% discount. What is its price after the discount?",
        "options": ["400", "420", "450", "480"],
        "answer": 0,
    },
    {
        "id": "fraction-order-1",
        "prompt": "Which fraction is the largest?",
        "options": ["3/5", "5/8", "2/3", "7/10"],
        "answer": 3,
    },
    {
        "id": "equation-1",
        "prompt": "A number doubled and then increased by 6 equals 20. What is the number?",
        "options": ["5", "6", "7", "8"],
        "answer": 2,
    },
    {
        "id": "clock-angle-1",
        "prompt": "What is the smaller angle between the clock hands at 3:00?",
        "options": ["0°", "90°", "180°", "270°"],
        "answer": 1,
    },
    {
        "id": "unit-price-1",
        "prompt": "Four notebooks cost 12 credits. At the same rate, how much do seven notebooks cost?",
        "options": ["18 credits", "20 credits", "21 credits", "24 credits"],
        "answer": 2,
    },
    {
        "id": "sequence-doubling-2",
        "prompt": "What number comes next: 5, 10, 20, 40, …?",
        "options": ["60", "70", "80", "90"],
        "answer": 2,
    },
    {
        "id": "probability-bag-1",
        "prompt": "A bag has 3 red balls and 2 blue balls. What is the chance of picking a red ball?",
        "options": ["1/5", "3/5", "2/3", "3/2"],
        "answer": 1,
    },
]

APTITUDE_QUESTION_COUNT = 5
APTITUDE_QUESTIONS_BY_ID = {question["id"]: question for question in APTITUDE_QUESTION_BANK}
LEGACY_APTITUDE_QUESTION_IDS = [question["id"] for question in APTITUDE_QUESTION_BANK[:APTITUDE_QUESTION_COUNT]]


def aptitude_question_ids() -> list[str]:
    return [question["id"] for question in APTITUDE_QUESTION_BANK]


def is_valid_aptitude_question_ids(ids) -> bool:
    return (
        isinstance(ids, list)
        and len(ids) == APTITUDE_QUESTION_COUNT
        and all(isinstance(question_id, str) and question_id in APTITUDE_QUESTIONS_BY_ID for question_id in ids)
    )


def public_aptitude_questions(ids: list[str]) -> list[dict]:
    """Return display data only; answer keys stay on the server."""
    questions = []
    for question_id in ids:
        question: Optional[dict] = APTITUDE_QUESTIONS_BY_ID.get(question_id)
        if question:
            questions.append({
                "id": question["id"],
                "prompt": question["prompt"],
                "options": list(question["options"]),
            })
    return questions


def aptitude_answer_key(ids: list[str]) -> list[int]:
    return [APTITUDE_QUESTIONS_BY_ID[question_id]["answer"] for question_id in ids]
