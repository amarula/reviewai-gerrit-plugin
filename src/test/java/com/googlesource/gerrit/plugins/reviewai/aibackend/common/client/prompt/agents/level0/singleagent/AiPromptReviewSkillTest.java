/*
 * Copyright (c) 2026. Amarula Solutions
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

package com.googlesource.gerrit.plugins.reviewai.aibackend.common.client.prompt.agents.level0.singleagent;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.mockStatic;
import static org.mockito.Mockito.when;

import com.google.gson.JsonParser;
import com.googlesource.gerrit.plugins.reviewai.aibackend.common.client.api.gerrit.GerritChange;
import com.googlesource.gerrit.plugins.reviewai.aibackend.common.client.prompt.AiPromptFactory;
import com.googlesource.gerrit.plugins.reviewai.aibackend.common.client.prompt.agents.level1.patchset.AiPromptReviewCode;
import com.googlesource.gerrit.plugins.reviewai.aibackend.common.model.data.ChangeSetData;
import com.googlesource.gerrit.plugins.reviewai.aibackend.common.model.data.ReviewAssistantStage;
import com.googlesource.gerrit.plugins.reviewai.config.Configuration;
import com.googlesource.gerrit.plugins.reviewai.config.Configuration.AgentSpecializationLevel;
import com.googlesource.gerrit.plugins.reviewai.interfaces.aibackend.common.client.code.context.ICodeContextPolicy;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import org.commonmark.node.BulletList;
import org.commonmark.node.FencedCodeBlock;
import org.commonmark.node.ListItem;
import org.commonmark.node.OrderedList;
import org.commonmark.node.Paragraph;
import org.commonmark.parser.Parser;
import org.junit.Test;

public class AiPromptReviewSkillTest {
  private static final String GUIDELINES_RESOURCE = "__files/skills/reviewGuidelines.txt";
  private static final String ROLE_RESOURCE = "__files/langchain/chatMemoryUserMessage.txt";

  @Test
  public void singleAgentPromptIncludesSkillAndPreservesConfiguredRole() throws Exception {
    Configuration config = configuration();
    String role = readResource(ROLE_RESOURCE).strip();
    when(config.getConfiguredAiSystemPromptInstructions()).thenReturn(Optional.of(role));

    try (var uiPrompts = mockStatic(GerritUiPromptLoader.class)) {
      var prompt =
          AiPromptFactory.getAiPrompt(
              config,
              new ChangeSetData(1),
              mock(GerritChange.class),
              mock(ICodeContextPolicy.class));

      assertEquals(AiPromptReview.class, prompt.getClass());
      String instructions = prompt.getDefaultAiAssistantInstructions();
      assertTrue(instructions.contains("# Role\n\n" + role));
      assertTrue(instructions.contains(readResource(GUIDELINES_RESOURCE).strip()));
      assertSpecialistGuidance(instructions);
      assertTrue(instructions.contains("# MANDATORY Response Format"));
      assertTrue(instructions.contains("\"replies\""));
      assertFalse(instructions.contains("description:"));
      uiPrompts.verifyNoInteractions();

      List<String> additionalInstructions = new ArrayList<>();
      prompt.addAiAssistantInstructions(additionalInstructions);
      assertTrue(
          String.join("\n", additionalInstructions)
              .contains(readResource(GUIDELINES_RESOURCE).strip()));
      assertSpecialistGuidance(String.join("\n", additionalInstructions));
    }
  }

  @Test
  public void skillPreservesGerritUiRoleWhenNoRoleIsConfigured() throws Exception {
    Configuration config = configuration();
    String role = readResource(ROLE_RESOURCE).strip();
    try (var uiPrompts = mockStatic(GerritUiPromptLoader.class)) {
      uiPrompts
          .when(() -> GerritUiPromptLoader.resolveReviewInstructions(anyString()))
          .thenReturn(role);
      var prompt =
          AiPromptFactory.getAiPrompt(
              config,
              new ChangeSetData(1),
              mock(GerritChange.class),
              mock(ICodeContextPolicy.class));

      String instructions = prompt.getDefaultAiAssistantInstructions();
      assertTrue(instructions.contains("# Role\n\n" + role));
      assertTrue(instructions.contains(readResource(GUIDELINES_RESOURCE).strip()));
    }
  }

  @Test
  public void scopedReviewUsesSharedSkillGuidelines() throws Exception {
    Configuration config = configuration();
    when(config.getAgentSpecializationLevel()).thenReturn(AgentSpecializationLevel.SCOPED_AGENTS);
    when(config.getAiReviewCommitMessages()).thenReturn(true);
    when(config.getMultiAgentMode()).thenReturn(true);
    when(config.getConfiguredAiSystemPromptInstructions())
        .thenReturn(Optional.of(readResource(ROLE_RESOURCE).strip()));
    ChangeSetData data = new ChangeSetData(1);
    data.setReviewAssistantStage(ReviewAssistantStage.REVIEW_CODE);

    var prompt =
        AiPromptFactory.getAiPrompt(
            config, data, mock(GerritChange.class), mock(ICodeContextPolicy.class));

    assertEquals(AiPromptReviewCode.class, prompt.getClass());
    assertTrue(
        prompt
            .getDefaultAiAssistantInstructions()
            .contains(readResource(GUIDELINES_RESOURCE).strip()));
    assertSpecialistGuidance(prompt.getDefaultAiAssistantInstructions());
    List<String> additionalInstructions = new ArrayList<>();
    prompt.addAiAssistantInstructions(additionalInstructions);
    assertTrue(
        String.join("\n", additionalInstructions)
            .contains(readResource(GUIDELINES_RESOURCE).strip()));
    assertSpecialistGuidance(String.join("\n", additionalInstructions));
  }

  @Test
  public void numberedRulesPreserveMultilineDirectivesAsMarkdownListItems() throws Exception {
    var fixture =
        JsonParser.parseString(readResource("__files/skills/markdown-rule-directives.json"))
            .getAsJsonObject();
    List<String> directives = new ArrayList<>();
    fixture.getAsJsonArray("directives").forEach(value -> directives.add(value.getAsString()));
    Configuration config = configuration();
    when(config.getDirective()).thenReturn(directives);
    var prompt =
        new AiPromptReview(
            config, new ChangeSetData(1), mock(GerritChange.class), mock(ICodeContextPolicy.class));

    String rules = prompt.getAiAssistantInstructionsReview();
    var document = Parser.builder().build().parse(rules);
    assertTrue(document.getFirstChild() instanceof OrderedList);
    var list = document.getFirstChild();
    assertNull(list.getNext());
    int itemCount = 0;
    for (var item = list.getFirstChild(); item != null; item = item.getNext()) {
      assertTrue(item instanceof ListItem);
      itemCount++;
    }
    assertEquals(10, itemCount);
    var firstDirective = list.getFirstChild().getNext().getNext();
    assertTrue(firstDirective.getFirstChild().getNext() instanceof BulletList);
    assertTrue(list.getLastChild().getLastChild() instanceof FencedCodeBlock);
    var code = (FencedCodeBlock) list.getLastChild().getLastChild();
    assertEquals(fixture.get("expected_code").getAsString(), code.getLiteral());
    assertTrue(rules.contains("10. " + directives.getLast().lines().findFirst().orElseThrow()));

    List<String> additionalInstructions = new ArrayList<>();
    prompt.addReviewInstructions(additionalInstructions);
    var embeddedList =
        Parser.builder().build().parse(additionalInstructions.getFirst()).getFirstChild().getNext();
    assertTrue(embeddedList instanceof OrderedList);
    assertTrue(embeddedList.getNext() instanceof Paragraph);
    assertTrue(embeddedList.getNext().getNext() instanceof BulletList);
  }

  private void assertSpecialistGuidance(String instructions) throws Exception {
    var expected =
        JsonParser.parseString(readResource("__files/skills/reviewSpecialists.json"))
            .getAsJsonArray();
    int previous = -1;
    for (var item : expected) {
      var entry = item.getAsJsonObject();
      String name = entry.get("name").getAsString().toLowerCase(Locale.ROOT).replace('_', '-');
      String section = "# Review guidance: " + name + "\n\n" + entry.get("guidance").getAsString();
      int index = instructions.indexOf(section);
      assertTrue(name, index > previous);
      assertEquals(name, index, instructions.lastIndexOf(section));
      assertFalse(instructions.contains(entry.get("identity").getAsString()));
      previous = index;
    }
  }

  private Configuration configuration() {
    Configuration config = mock(Configuration.class);
    when(config.getAgentSpecializationLevel()).thenReturn(AgentSpecializationLevel.SINGLE_AGENT);
    return config;
  }

  private String readResource(String name) throws Exception {
    try (InputStream resource = getClass().getClassLoader().getResourceAsStream(name)) {
      assertNotNull(name, resource);
      return new String(resource.readAllBytes(), StandardCharsets.UTF_8);
    }
  }
}
