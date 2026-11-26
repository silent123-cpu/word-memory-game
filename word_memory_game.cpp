/*
 * ==========================================================================
 *  单词记忆闯关小游戏  (Word Memory Challenge)
 * --------------------------------------------------------------------------
 *  语言标准 : C++11 及以上
 *  依赖     : 仅 C++ 标准库，无第三方库
 *  编译器   : g++ / MinGW(Dev-C++) / Visual Studio / clang++ 均可直接编译
 *
 *  【中文显示 / 源码编码说明】请务必看一眼，否则 Windows 上可能乱码
 *  本文件以 UTF-8 编码保存。
 *  1) Windows 控制台默认 GBK 代码页，若中文乱码：
 *       运行前在终端执行  chcp 65001   （推荐）
 *       或把本文件另存为 ANSI/GBK 编码后重新编译（Dev-C++ 常用做法）
 *  2) Visual Studio 若出现 C4819 警告或输出乱码：
 *       把源文件保存为 “UTF-8 带签名(BOM)”，或添加编译选项 /utf-8
 *  3) Linux / macOS 终端默认 UTF-8，无需任何设置
 *  说明：为保证“仅使用标准库”，代码不调用任何 Windows API。
 * ==========================================================================
 */

#include <algorithm>   // std::shuffle
#include <cctype>      // std::isspace / std::tolower
#include <clocale>     // std::setlocale
#include <cstddef>     // std::size_t
#include <ctime>       // std::time
#include <iomanip>     // std::setw / std::setprecision / std::fixed / std::left / std::right
#include <iostream>    // std::cin / std::cout
#include <limits>      // std::numeric_limits / std::streamsize
#include <numeric>     // std::iota
#include <random>      // std::mt19937
#include <string>      // std::string
#include <vector>      // std::vector

/* ========================================================================
 * 一、可配置常量：调整玩法只改这里
 * ====================================================================== */
const int         QUESTIONS_PER_ROUND = 10;   // 每轮题目数量
const bool        CASE_SENSITIVE      = true; // true=完全匹配(区分大小写)，false=忽略大小写
const std::string CANCEL_MARK         = "#";  // 添加单词时输入该标记可取消返回菜单

/* ========================================================================
 * 二、数据结构定义
 * ====================================================================== */

// 一条单词记录：英文单词 + 中文释义
struct WordEntry {
    std::string english;
    std::string chinese;
};

// 答题统计：只累加、从不重置，生命周期与主函数一致
struct Statistics {
    int correctCount; // 答对题数
    int wrongCount;   // 答错题数

    Statistics() : correctCount(0), wrongCount(0) {}

    int total() const { return correctCount + wrongCount; }

    // 未答题时返回 0，避免除零
    double accuracy() const {
        if (total() == 0) return 0.0;
        return 100.0 * correctCount / static_cast<double>(total());
    }
};

/* ========================================================================
 * 三、内置初始单词库
 *     扩充词汇【只改下面这个列表】：按 {"英文", "中文"} 格式增删行即可，
 *     行数不限；若把列表清空，则启动后词库为空，可用于测试空词库分支。
 * ====================================================================== */
std::vector<WordEntry> createDefaultWordBank() {
    return {
        {"apple",     "苹果"},
        {"banana",    "香蕉"},
        {"book",      "书；书籍"},
        {"chair",     "椅子"},
        {"computer",  "电脑；计算机"},
        {"dream",     "梦想；梦"},
        {"friend",    "朋友"},
        {"garden",    "花园"},
        {"happy",     "快乐的；高兴的"},
        {"library",   "图书馆"},
        {"mountain",  "山；山脉"},
        {"notebook",  "笔记本"},
        {"orange",    "橙子；橙色"},
        {"pencil",    "铅笔"},
        {"river",     "河流"},
        {"school",    "学校"},
        {"teacher",   "老师"},
        {"umbrella",  "雨伞"},
        {"window",    "窗户"},
        {"yesterday", "昨天"}
    };
}

/* ========================================================================
 * 四、通用工具函数
 * ====================================================================== */

// 去掉字符串首尾空白字符，避免玩家多打空格导致误判
std::string trim(const std::string& text) {
    std::string::size_type begin = 0;
    while (begin < text.size() &&
           std::isspace(static_cast<unsigned char>(text[begin]))) {
        ++begin;
    }
    std::string::size_type end = text.size();
    while (end > begin &&
           std::isspace(static_cast<unsigned char>(text[end - 1]))) {
        --end;
    }
    return text.substr(begin, end - begin);
}

// 转小写：用于“忽略大小写”模式与重复单词检测
// 先转 unsigned char 再调用 tolower，防止负 char 引发未定义行为
std::string toLower(std::string text) {
    for (std::string::size_type i = 0; i < text.size(); ++i) {
        text[i] = static_cast<char>(
            std::tolower(static_cast<unsigned char>(text[i])));
    }
    return text;
}

// 判定答案：默认完全匹配；CASE_SENSITIVE 改为 false 后忽略大小写
bool isAnswerCorrect(const std::string& input, const std::string& expected) {
    if (CASE_SENSITIVE) {
        return input == expected;
    }
    return toLower(input) == toLower(expected);
}

// 清空 cin 的错误标志 + 当前行残留内容，防止非法输入造成死循环卡死
void clearInputBuffer() {
    std::cin.clear();
    std::cin.ignore(std::numeric_limits<std::streamsize>::max(), '\n');
}

// 读取一整行并去除首尾空白；返回 false 表示输入流结束(EOF/Ctrl+Z/Ctrl+D)
bool readLine(const std::string& prompt, std::string& out) {
    std::cout << prompt;
    if (!std::getline(std::cin, out)) {
        return false;
    }
    out = trim(out);
    return true;
}

// 读取菜单选项：非数字输入会清空缓冲区并返回 -1；输入流结束返回 -2
int readMenuChoice(const std::string& prompt) {
    int choice = 0;
    std::cout << prompt;
    if (!(std::cin >> choice)) {
        if (std::cin.eof()) {
            return -2;       // 通知主循环安全退出
        }
        clearInputBuffer();  // 关键：清除 failbit 与整行垃圾数据
        return -1;
    }
    // 吃掉数字后面的换行，保证后续 getline 读到干净的一行
    std::cin.ignore(std::numeric_limits<std::streamsize>::max(), '\n');
    return choice;
}

// 检测英文单词是否已存在（忽略大小写），避免词库出现歧义题
bool containsEnglish(const std::vector<WordEntry>& bank, const std::string& english) {
    const std::string target = toLower(english);
    for (std::vector<WordEntry>::const_iterator it = bank.begin();
         it != bank.end(); ++it) {
        if (toLower(it->english) == target) return true;
    }
    return false;
}

// 输出统计，正确率保留两位小数；保存并恢复流格式，避免影响其它输出
void printAccuracy(const std::string& label, const Statistics& stat) {
    const std::ios::fmtflags oldFlags = std::cout.flags();
    const std::streamsize    oldPrec  = std::cout.precision();

    std::cout << label << "：共 " << stat.total() << " 题，答对 "
              << stat.correctCount << " 题，答错 " << stat.wrongCount
              << " 题，正确率 " << std::fixed << std::setprecision(2)
              << stat.accuracy() << "%\n";

    std::cout.flags(oldFlags);
    std::cout.precision(oldPrec);
}

/* ========================================================================
 * 五、界面显示
 * ====================================================================== */

// 欢迎首页：标题 + 简介 + 按回车进入主菜单
void showWelcomePage() {
    std::cout << "\n";
    std::cout << "============================================================\n";
    std::cout << "          WORD MEMORY CHALLENGE  单词记忆闯关              \n";
    std::cout << "============================================================\n";
    std::cout << "\n";
    std::cout << "  游戏简介：\n";
    std::cout << "    系统给出中文释义，你来写出对应的英文单词。\n";
    std::cout << "    每轮 " << QUESTIONS_PER_ROUND
              << " 题，拼写错误会立即显示正确答案。\n";
    std::cout << "    一轮结束显示本轮正确率，成绩自动累计到全局统计。\n";
    std::cout << "\n";
    std::cout << "  还可以：浏览词库、临时添加自己的单词、查看累计正确率。\n";
    std::cout << "\n";
    std::cout << "============================================================\n";
    std::cout << "  按【回车键】进入主菜单 ...";

    std::string dummy;
    if (!std::getline(std::cin, dummy)) {
        // 输入流已结束，不做处理，由主循环统一安全退出
    }
}

// 主菜单
void showMainMenu() {
    std::cout << "\n------------------- 主 菜 单 -------------------\n"
              << "  1) 开始单词闯关\n"
              << "  2) 查看全部单词库\n"
              << "  3) 添加新单词（临时生效，退出后失效）\n"
              << "  4) 查看答题统计\n"
              << "  5) 退出游戏\n"
              << "------------------------------------------------\n";
}

/* ========================================================================
 * 六、五大功能实现
 * ====================================================================== */

// 功能 1：一轮闯关。返回 false 表示输入流结束，主循环应退出
bool playOneRound(const std::vector<WordEntry>& bank, Statistics& globalStat) {
    const int bankSize = static_cast<int>(bank.size());

    // 随机引擎：以时间作种子，兼容旧版 MinGW（其 random_device 可能退化）
    static std::mt19937 rng(
        static_cast<unsigned int>(std::time(nullptr)) ^ 0x9E3779B9u);

    // 生成题目下标并打乱：词库够大时一轮内不重复，不够时循环使用
    std::vector<int> order(bankSize);
    std::iota(order.begin(), order.end(), 0);

    Statistics roundStat; // 本轮统计，只用于显示，最终并入 globalStat

    std::cout << "\n===== 闯关开始（本轮 " << QUESTIONS_PER_ROUND
              << " 题）=====\n";
    std::cout << "      当前词库共 " << bankSize << " 个单词\n\n";

    for (int questionNo = 1; questionNo <= QUESTIONS_PER_ROUND; ++questionNo) {
        if ((questionNo - 1) % bankSize == 0) {
            std::shuffle(order.begin(), order.end(), rng);
        }
        const WordEntry& current = bank[order[(questionNo - 1) % bankSize]];

        std::cout << "【第 " << questionNo << " / "
                  << QUESTIONS_PER_ROUND << " 题】\n";
        std::cout << "  中文释义：" << current.chinese << "\n";

        // 输入校验：空输入不计入答题数并重新提示；
        // 非空输入一律正常判定（答错计入统计并显示正确单词）；
        // 用 getline 读整行，任何特殊字符都不会破坏输入流；
        // 遇到 EOF 则提前结束本轮，绝不陷入死循环。
        std::string answer;
        while (true) {
            std::cout << "  请输入英文单词：";
            if (!std::getline(std::cin, answer)) {
                std::cout << "\n  检测到输入结束，本轮提前结束。\n";
                printAccuracy("  已作答部分", roundStat);
                globalStat.correctCount += roundStat.correctCount;
                globalStat.wrongCount   += roundStat.wrongCount;
                return false;
            }
            answer = trim(answer);
            if (answer.empty()) {
                std::cout << "  输入不能为空，请重新输入。\n";
                continue;
            }
            break;
        }

        if (isAnswerCorrect(answer, current.english)) {
            std::cout << "  [正确] 回答正确！\n\n";
            ++roundStat.correctCount;
        } else {
            std::cout << "  [错误] 正确答案是："
                      << current.english << "\n\n";
            ++roundStat.wrongCount;
        }
    }

    // 本轮结算：先算本轮正确率，再并入全局累计
    std::cout << "===== 本轮结束 =====\n";
    printAccuracy("  本轮成绩", roundStat);
    globalStat.correctCount += roundStat.correctCount;
    globalStat.wrongCount   += roundStat.wrongCount;
    printAccuracy("  全局累计", globalStat);
    std::cout << "\n";
    return true;
}

// 功能 2：查看全部单词库
void showWordBank(const std::vector<WordEntry>& bank) {
    std::cout << "\n===== 单词库（共 " << bank.size()
              << " 个单词）=====\n";
    if (bank.empty()) {
        std::cout << "  暂无单词，请先添加单词\n";
        return;
    }
    std::cout << "  序号   英文单词            中文释义\n";
    std::cout << "  ------------------------------------------------\n";
    for (std::size_t i = 0; i < bank.size(); ++i) {
        // 中文列放在最后，避免 setw 按字节数计算造成中文对不齐
        std::cout << "  " << std::right << std::setw(3) << (i + 1) << ".  "
                  << std::left << std::setw(18) << bank[i].english
                  << bank[i].chinese << "\n";
    }
    std::cout << "  ------------------------------------------------\n";
    std::cout << "  提示：玩家新增的单词只在本次运行期间有效。\n";
}

// 功能 3：添加新单词（空输入重输、重复检测、"#" 取消）
// 返回 false 表示输入流结束
bool addNewWord(std::vector<WordEntry>& bank) {
    std::cout << "\n===== 添加新单词 =====\n";
    std::cout << "  （随时输入 " << CANCEL_MARK << " 可取消并返回主菜单）\n";

    std::string english;
    while (true) {
        if (!readLine("  请输入英文单词：", english)) return false;
        if (english == CANCEL_MARK) {
            std::cout << "  已取消添加。\n";
            return true;
        }
        if (english.empty()) {
            std::cout << "  英文不能为空，请重新输入。\n";
            continue;
        }
        if (containsEnglish(bank, english)) {
            std::cout << "  该单词已在词库中，请换一个。\n";
            continue;
        }
        break;
    }

    std::string chinese;
    while (true) {
        if (!readLine("  请输入中文释义：", chinese)) return false;
        if (chinese == CANCEL_MARK) {
            std::cout << "  已取消添加。\n";
            return true;
        }
        if (chinese.empty()) {
            std::cout << "  中文释义不能为空，请重新输入。\n";
            continue;
        }
        break;
    }

    WordEntry entry = {english, chinese}; // 聚合初始化，兼容 C++11
    bank.push_back(entry);
    std::cout << "  添加成功：" << english << " -- " << chinese << "\n";
    std::cout << "  当前词库共 " << bank.size() << " 个单词。\n";
    return true;
}

// 功能 4：查看全局答题统计
void showStatistics(const Statistics& globalStat) {
    std::cout << "\n===== 全局答题统计 =====\n";
    if (globalStat.total() == 0) {
        std::cout << "  暂无答题记录，先去闯一关吧！\n";
        return;
    }
    printAccuracy("  累计成绩", globalStat);
    std::cout << "  说明：跨对局累计，仅在关闭程序时清空。\n";
}

/* ========================================================================
 * 七、主程序：容器全部使用值语义，无 new/delete，无内存泄漏
 * ====================================================================== */
int main() {
    std::setlocale(LC_ALL, ""); // 尽量按系统区域设置处理字符

    std::vector<WordEntry> wordBank = createDefaultWordBank();
    Statistics globalStat;        // 全局累计统计，全程不重置

    showWelcomePage();

    bool keepRunning = true;
    while (keepRunning) {
        showMainMenu();
        const int choice = readMenuChoice("  请选择（1-5）：");

        switch (choice) {
        case 1: // 开始闯关
            if (wordBank.empty()) {
                // 词库为空时给出明确提示并自动返回主菜单
                std::cout << "\n  暂无单词，请先添加单词\n";
                break;
            }
            if (!playOneRound(wordBank, globalStat)) {
                keepRunning = false;
            }
            break;
        case 2: // 查看词库
            showWordBank(wordBank);
            break;
        case 3: // 添加单词
            if (!addNewWord(wordBank)) {
                keepRunning = false;
            }
            break;
        case 4: // 查看统计
            showStatistics(globalStat);
            break;
        case 5: // 退出
            keepRunning = false;
            break;
        case -2: // 输入流结束(Ctrl+Z / Ctrl+D)，安全退出
            keepRunning = false;
            break;
        default: // 非数字、越界数字等一切非预期输入
            std::cout << "  输入无效，请输入 1-5 之间的数字。\n";
            break;
        }
    }

    std::cout << "\n===== 感谢游玩，再见！=====\n";
    if (globalStat.total() > 0) {
        printAccuracy("  本次运行最终成绩", globalStat);
    }
    return 0;
}
